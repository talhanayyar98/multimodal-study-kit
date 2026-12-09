import type { ConsentDecision, ConsentRecord } from './manifest.js';
import type { Sensor, SensorDisclosure } from './sensor.js';
import { sha256Hex } from './util/sha256.js';

/** The participant's decision, as recorded by `session.consent()`. */
export interface ConsentInput {
  /** Version label of the consent text shown, e.g. the ethics approval reference. */
  textVersion: string;
  /**
   * The exact consent text (or HTML) shown. Only its SHA-256 goes into the manifest, so you can
   * later prove which text a participant saw without storing it with every session.
   */
  text?: string;
  /** Sensor ids the participant agreed to. Every other configured sensor is declined. */
  granted: readonly string[];
  /** Opt-ins the participant agreed to, as `<sensorId>.<option>` keys from `describe()`. */
  grantedOptions?: readonly string[];
}

/** Everything `session.describe()` returns. */
export interface SessionDisclosure {
  sensors: SensorDisclosure[];
  /**
   * When the session belongs to a group: what that means for the participant, in English or
   * Finnish. Null otherwise. The consent screens show it.
   */
  group: string | null;
  /**
   * Default text generated from the configuration, in English or Finnish. Use it as a starting
   * point inside your ethics-approved consent form; translate or rewrite as needed and record the
   * version you show.
   */
  text: string;
}

export function discloseSensor(sensor: Sensor, language?: string): SensorDisclosure {
  const { options: translated, ...base } = sensor.describe(language);
  return {
    sensorId: sensor.id,
    ...base,
    options: (sensor.options ?? []).map((o) => {
      const t = translated?.find((x) => x.id === o.id);
      return {
        ...o,
        ...(t && { title: t.title, description: t.description }),
        key: `${sensor.id}.${o.id}`,
      };
    }),
  };
}

export function describeSensors(
  sensors: readonly Sensor[],
  language?: string,
  inGroup = false,
): SessionDisclosure {
  const disclosures = sensors.map((s) => discloseSensor(s, language));
  const words = /^fi(-|$)/i.test(language ?? '') ? FINNISH : ENGLISH;
  const group = inGroup ? words.group : null;
  return {
    sensors: disclosures,
    group,
    text: [...(group ? [group] : []), ...disclosures.map((d) => disclosureText(d, words))].join(
      '\n\n',
    ),
  };
}

const ENGLISH = {
  record: 'We record',
  never: 'We never record',
  optional: 'Optional',
  and: '; and ',
  group:
    'You take part together with others, each on your own device. Your recording is put on one timeline with theirs, so that we can see what happened at the same moment. They don’t see your data. If you leave the study, only your own data is deleted.',
};
const FINNISH = {
  record: 'Tallennamme',
  never: 'Emme koskaan tallenna',
  optional: 'Valinnainen',
  and: ' ja ',
  group:
    'Osallistut yhdessä muiden kanssa, kukin omalla laitteellaan. Tallenteesi sijoitetaan samalle aikajanalle heidän tallenteidensa kanssa, jotta näemme, mitä tapahtui samalla hetkellä. He eivät näe tietojasi. Jos lopetat tutkimuksen, vain omat tietosi poistetaan.',
};

function disclosureText(d: SensorDisclosure, words: typeof ENGLISH): string {
  const lines = [`${d.title}. ${d.summary}`];
  if (d.records.length) lines.push(`${words.record}: ${joinList(d.records, words.and)}.`);
  if (d.neverRecords.length) lines.push(`${words.never}: ${joinList(d.neverRecords, words.and)}.`);
  for (const o of d.options) lines.push(`${words.optional} (${o.title}): ${o.description}`);
  return lines.join('\n');
}

function joinList(items: readonly string[], and: string): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join('; ')}${and}${items.at(-1) ?? ''}`;
}

/**
 * Build the consent record. Throws on ids that aren't configured, so a typo can't silently
 * decline (or grant) the wrong thing.
 */
export async function buildConsentRecord(
  input: ConsentInput,
  sensors: readonly Sensor[],
  decidedAt: string,
): Promise<ConsentRecord> {
  if (typeof input.textVersion !== 'string' || !input.textVersion.trim()) {
    throw new TypeError('consent: textVersion is required');
  }
  if (input.textVersion.length > 128)
    throw new TypeError('consent: textVersion is longer than 128');
  const sensorIds = new Set(sensors.map((s) => s.id));
  for (const id of input.granted) {
    if (!sensorIds.has(id)) {
      throw new TypeError(
        `consent: "${id}" is not a configured sensor (have: ${[...sensorIds].join(', ')})`,
      );
    }
  }
  const optionKeys = new Set(
    sensors.flatMap((s) => (s.options ?? []).map((o) => `${s.id}.${o.id}`)),
  );
  for (const key of input.grantedOptions ?? []) {
    if (!optionKeys.has(key)) {
      throw new TypeError(
        `consent: "${key}" is not a requested option (have: ${[...optionKeys].join(', ') || 'none'})`,
      );
    }
  }

  const granted = new Set(input.granted);
  const grantedOptions = new Set(input.grantedOptions ?? []);
  const decisions: Record<string, ConsentDecision> = {};
  for (const s of sensors) decisions[s.id] = granted.has(s.id) ? 'granted' : 'declined';
  const options: Record<string, ConsentDecision> = {};
  for (const key of optionKeys) options[key] = grantedOptions.has(key) ? 'granted' : 'declined';

  return {
    textVersion: input.textVersion,
    textSha256: input.text === undefined ? null : await sha256Hex(input.text),
    decidedAt,
    decisions,
    options,
    withdrawal: null,
  };
}

/** Option ids granted to one sensor, without the prefix. An option on a declined sensor is moot. */
export function grantedOptionsFor(record: ConsentRecord, sensorId: string): Set<string> {
  const out = new Set<string>();
  if (record.decisions[sensorId] !== 'granted') return out;
  const prefix = `${sensorId}.`;
  for (const [key, decision] of Object.entries(record.options)) {
    if (decision === 'granted' && key.startsWith(prefix)) out.add(key.slice(prefix.length));
  }
  return out;
}
