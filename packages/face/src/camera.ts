/** Camera access. Records only the delivered format, never device ids or labels. */

export interface CameraFormat {
  width: number | null;
  height: number | null;
  frameRate: number | null;
}

export async function openCamera(req: {
  width: number;
  height: number;
  frameRate: number;
}): Promise<MediaStream> {
  const media = (globalThis as { navigator?: { mediaDevices?: Partial<MediaDevices> } }).navigator
    ?.mediaDevices;
  if (!media?.getUserMedia) {
    throw cameraError(
      'insecure-context',
      'camera unavailable: getUserMedia is missing (needs https or localhost)',
    );
  }
  try {
    return await media.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: req.width },
        height: { ideal: req.height },
        frameRate: { ideal: req.frameRate },
      },
    });
  } catch (error) {
    throw cameraError(cameraErrorCode(error), cameraErrorMessage(error), error);
  }
}

/** MediaPipe needs WebGL even when it computes on the CPU. Some browsers have it turned off. */
export function requireWebGl(): void {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (!gl) throw cameraError('unsupported', 'this browser has no WebGL, which MediaPipe needs');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
}

/**
 * Start playing the camera picture. Some cameras open but never show one, e.g. when another app
 * uses them, and then `play()` waits forever.
 */
export async function playVideo(
  video: HTMLVideoElement,
  signal: AbortSignal,
  timeoutMs = 10_000,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const given = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(cameraError('in-use', 'the camera opened but shows no picture'));
    }, timeoutMs);
    signal.addEventListener(
      'abort',
      () => {
        reject(new Error('cancelled'));
      },
      { once: true },
    );
  });
  try {
    await Promise.race([video.play(), given]);
  } finally {
    clearTimeout(timer);
  }
}

/** An error with a `code`, which core passes on so UIs can give specific help. */
function cameraError(code: string | null, message: string, cause?: unknown): Error {
  const error = new Error(message, { cause });
  return code === null ? error : Object.assign(error, { code });
}

/** See `SensorState.errorCode` in core. */
export function cameraErrorCode(error: unknown): string | null {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
      // Chromium tells "blocked for this site" apart from "the OS doesn't let the browser use it".
      return /system/i.test((error as Error).message)
        ? 'permission-denied-system'
        : 'permission-denied';
    case 'SecurityError':
      return 'permission-denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'not-found';
    case 'NotReadableError':
    case 'AbortError':
      return 'in-use';
    default:
      return null;
  }
}

export function cameraErrorMessage(error: unknown): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'camera permission denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'no suitable camera found';
    case 'NotReadableError':
    case 'AbortError':
      return 'camera is in use by another application or unavailable';
    default:
      return `camera unavailable: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export function formatOf(stream: MediaStream): CameraFormat {
  const s = stream.getVideoTracks()[0]?.getSettings() ?? {};
  return {
    width: typeof s.width === 'number' ? s.width : null,
    height: typeof s.height === 'number' ? s.height : null,
    frameRate: typeof s.frameRate === 'number' ? Math.round(s.frameRate * 100) / 100 : null,
  };
}
