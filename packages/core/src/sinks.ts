import type { SessionBundle, StreamPart } from './export/bundle.js';
import { bundleToZip } from './export/zip.js';
import type { SessionManifest } from './manifest.js';

export interface WithdrawalNotice {
  sessionId: string;
  studyId: string;
  participantId: string;
  /** The manifest stub (`status: 'withdrawn'`, no streams), or null if the session never started. */
  manifest: SessionManifest | null;
}

/** New data of a session in progress, for sinks that deliver while recording. */
export interface SessionProgress {
  readonly sessionId: string;
  /** Rows that were just saved locally. */
  readonly parts: readonly StreamPart[];
  /** The manifest as of now. Stream statistics are placeholders until the session ends. */
  manifest(): SessionManifest;
  /** Every stream's file path and header, so the parts can be put together without `onEnd`. */
  readonly files: readonly { path: string; stream: string; header: string }[];
}

/**
 * Where a session's data goes. Sinks are called in order; a failing sink doesn't stop the others,
 * and local data is kept until every sink has succeeded.
 */
export interface Sink {
  readonly name: string;
  /**
   * Optional early delivery while the session records. Best effort: `onEnd` gets the whole bundle
   * and must make sure everything arrived. Must not throw or block.
   */
  onProgress?(progress: SessionProgress): void;
  /** Deliver the finished bundle. May be called again if it failed (`session.retryDelivery()`). */
  onEnd?(bundle: SessionBundle): Promise<void>;
  /**
   * The participant withdrew: delete anything this sink already holds for the session. May be
   * called again if it failed (`session.withdraw()` retries).
   */
  onWithdraw?(notice: WithdrawalNotice): Promise<void>;
}

export interface SinkResult {
  name: string;
  ok: boolean;
  error?: string;
}

/** Call every sink in order. One failing doesn't stop the others. */
export async function runSinks(
  sinks: readonly Sink[],
  call: (sink: Sink) => Promise<void> | undefined,
): Promise<SinkResult[]> {
  const results: SinkResult[] = [];
  for (const sink of sinks) {
    try {
      await call(sink);
      results.push({ name: sink.name, ok: true });
    } catch (error) {
      results.push({ name: sink.name, ok: false, error: errorMessage(error) });
    }
  }
  return results;
}

export interface DownloadSinkOptions {
  /** File name without extension. Default: `session_<sessionId>`. */
  filename?: (bundle: SessionBundle) => string;
  /** How to hand over the Blob. Default: a temporary `<a download>` click. Injectable for tests. */
  save?: (blob: Blob, filename: string) => void | Promise<void>;
}

/**
 * Download the bundle as `session_<id>.zip` in the participant's browser when the session ends.
 * Good for piloting and for studies where participants send the file themselves. Nothing has
 * left the device before `end()`, so `onWithdraw` has nothing to delete.
 */
export function downloadSink(options: DownloadSinkOptions = {}): Sink {
  return {
    name: 'download',
    async onEnd(bundle) {
      const blob = await bundleToZip(bundle);
      const name = `${options.filename?.(bundle) ?? bundle.folderName}.zip`;
      await (options.save ?? saveViaAnchor)(blob, name);
    },
    async onWithdraw() {
      // Nothing was sent anywhere.
    },
  };
}

function saveViaAnchor(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') {
    throw new Error('downloadSink: no document to download from (pass options.save)');
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}
