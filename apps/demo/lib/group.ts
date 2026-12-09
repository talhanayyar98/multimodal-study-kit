/** Puts the recordings of a group's members on one timeline, for the researcher view. */
import type { SessionManifest } from '@mmstudykit/core';

import { findGaps } from './check';
import type { Gap } from './check';
import type { Lane } from './draw';
import { loadLane } from './open';
import type { Marker } from './open';
import type { Recording } from './recording';

/** Members whose sessions name the same group. */
export interface GroupFound {
  id: string;
  /** Everyone who took part, also those who left. */
  recordings: Recording[];
}

/**
 * Groups with at least two members who didn't leave. A member who took part twice counts once:
 * their latest recording.
 */
export function findGroups(recordings: readonly Recording[]): GroupFound[] {
  const byId = new Map<string, Map<string, Recording>>();
  for (const r of recordings) {
    const id = r.manifest.group?.id;
    if (!id) continue;
    const members = byId.get(id) ?? new Map<string, Recording>();
    const before = members.get(r.manifest.session.participantId);
    if (!before || before.manifest.session.startedAt < r.manifest.session.startedAt)
      members.set(r.manifest.session.participantId, r);
    byId.set(id, members);
  }
  return [...byId]
    .map(([id, members]) => ({ id, recordings: [...members.values()] }))
    .filter((g) => g.recordings.filter((r) => r.manifest.session.status !== 'withdrawn').length > 1)
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
}

/** How a member's clock was lined up. */
export type LinedUpBy = 'time-server' | 'wall-clock';

/** One stretch of a session, from `start` on, in which `reference = t + offset`. */
interface Piece {
  start: number;
  offset: number;
  by: LinedUpBy;
}

/**
 * Where the session's clock relates to the others: one offset per stretch between reloads and
 * sleeps. Python's `load_group` also fits how fast the clocks drift apart; over a few minutes,
 * that's a few milliseconds, which a timeline doesn't show.
 */
async function pieces(recording: Recording): Promise<Piece[]> {
  const { clock, session } = recording.manifest;
  const starts = [
    ...new Set([
      0,
      ...clock.segments.map((s) => s.t),
      ...clock.discontinuities.filter((d) => d.kind !== 'reload-gap').map((d) => d.t),
    ]),
  ].sort((a, b) => a - b);
  const sync = clock.reference ? await recording.table('clock.sync') : null;
  const syncT = sync?.times ?? new Float64Array();
  const reference = sync?.numbers('reference') ?? new Float64Array();
  const rtt = sync?.numbers('rtt') ?? new Float64Array();

  const out: Piece[] = [];
  for (const [i, start] of starts.entries()) {
    const end = starts[i + 1] ?? Infinity;
    const inside = (t: number) => t >= start && t < end;
    // The comparisons nearly as quick as the quickest, the quicker ones counting more.
    const rows = [...syncT.keys()].filter((j) => inside(syncT[j] ?? NaN));
    const quickest = Math.min(...rows.map((j) => rtt[j] ?? Infinity));
    const good = rows.filter((j) => (rtt[j] ?? Infinity) <= 2 * quickest + 1);
    if (good.length) {
      let sum = 0;
      let weights = 0;
      for (const j of good) {
        const w = 1 / ((rtt[j] ?? 0) / 2 + 0.05) ** 2;
        sum += w * ((reference[j] ?? 0) - (syncT[j] ?? 0));
        weights += w;
      }
      out.push({ start, offset: sum / weights, by: 'time-server' });
      continue;
    }
    const anchors = clock.anchors.filter((a) => inside(a.t));
    if (anchors.length) {
      const mean = anchors.reduce((s, a) => s + a.wallClockMs - a.t, 0) / anchors.length;
      out.push({ start, offset: mean, by: 'wall-clock' });
      continue;
    }
    const last = out.at(-1);
    out.push(
      last
        ? { ...last, start }
        : { start, offset: Date.parse(session.startedAt), by: 'wall-clock' },
    );
  }
  return out;
}

export interface Member {
  recording: Recording;
  participantId: string;
  role: string | null;
  /** Session time → group time. */
  toGroup: (t: number) => number;
  by: LinedUpBy;
}

export interface GroupOpened {
  id: string;
  manifest: SessionManifest;
  /** Members who took part, in the order they started. */
  members: Member[];
  /** Members who left the study: their data was deleted. */
  left: string[];
  durationMs: number;
  /** `wall-clock` if any member was lined up by their wall clock somewhere. */
  by: LinedUpBy;
  lanes: Lane[];
  gaps: Gap[];
  events: { id: string; label: string; member: string; markers: Marker[] }[];
}

/** What the group timeline shows of each member. */
const SHOWN: [stream: string, column: string | null, label: string][] = [
  ['face.headpose', 'yaw', 'Head turned left or right'],
  ['pointer.move', null, 'Pointer movement'],
  ['keyboard.keystrokes', null, 'Keystrokes'],
];

export async function openGroup({ id, recordings }: GroupFound): Promise<GroupOpened> {
  const present = recordings.filter((r) => r.manifest.session.status !== 'withdrawn');
  const lined = await Promise.all(
    present.map(async (recording) => {
      const found = await pieces(recording);
      const at = (t: number) => {
        const piece = found.findLast((p) => p.start <= t) ?? found[0];
        return t + (piece?.offset ?? 0);
      };
      return {
        recording,
        at,
        by: found.some((p) => p.by === 'wall-clock') ? 'wall-clock' : 'time-server',
      } as const;
    }),
  );
  const zero = Math.min(...lined.map((m) => m.at(0)));
  const members: Member[] = lined
    .map(({ recording, at, by }) => ({
      recording,
      participantId: recording.manifest.session.participantId,
      role: recording.manifest.group?.role ?? null,
      toGroup: (t: number) => at(t) - zero,
      by,
    }))
    .sort((a, b) => a.toGroup(0) - b.toGroup(0));

  const lanes: Lane[] = [];
  const gaps: Gap[] = [];
  const events: GroupOpened['events'] = [];
  for (const m of members) {
    const { recording, participantId: who } = m;
    const markers = await recording.table('task.markers');
    events.push({
      id: `${who}:task`,
      label: `${who} · Events in the task`,
      member: who,
      markers: Array.from(markers.times, (t, i) => ({
        t: m.toGroup(t),
        name: String(markers.row(i)[1]),
      })),
    });
    for (const gap of await findGaps(recording))
      gaps.push({ ...gap, start: m.toGroup(gap.start), end: m.toGroup(gap.end), member: who });
  }
  // A measure's rows next to each other, one per member, so they can be compared.
  for (const [stream, column, label] of SHOWN) {
    for (const m of members) {
      const { recording, participantId: who } = m;
      if (!recording.manifest.streams.some((s) => s.name === stream && s.stats.count)) continue;
      const lane = await loadLane(recording, stream, column, `${who} · ${label}`);
      if (lane.times.length)
        lanes.push({
          ...lane,
          id: `${who}:${lane.id}`,
          member: who,
          times: lane.times.map(m.toGroup),
        });
    }
  }

  const [first] = members;
  if (!first) throw new Error(`Everyone in group ${id} left the study.`);
  return {
    id,
    manifest: first.recording.manifest,
    members,
    left: recordings
      .filter((r) => r.manifest.session.status === 'withdrawn')
      .map((r) => r.manifest.session.participantId),
    durationMs: Math.max(...members.map((m) => m.toGroup(m.recording.durationMs))),
    by: members.some((m) => m.by === 'wall-clock') ? 'wall-clock' : 'time-server',
    lanes,
    gaps,
    events,
  };
}
