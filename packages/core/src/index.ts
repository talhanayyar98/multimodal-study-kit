/**
 * @mmstudykit/core: session, clock, consent, streams, markers, recorder and export.
 */
export { createSession, isValidId, Session, SessionStateError } from './session.js';
export type {
  EndResult,
  MarkerSource,
  MarkOptions,
  SessionConfig,
  SessionEvents,
  SessionState,
  StartResult,
  WithdrawResult,
} from './session.js';

export type { ConsentInput, SessionDisclosure } from './consent.js';
export type {
  Sensor,
  SensorContext,
  SensorDescription,
  SensorDisclosure,
  SensorOptionRequest,
  SensorPrivacyFlags,
  SensorState,
  SensorStatus,
} from './sensor.js';
export type { ColumnSpec, ResolvedStream, StreamSpec } from './streams.js';
export { checkPayload, resolveStream } from './streams.js';
export type { RecorderOptions } from './recorder.js';
export type { ClockState, LastSeen, TimeSource } from './clock.js';
export { timeServer } from './clock-sync.js';
export type { ClockReading, ReferenceClock, TimeServerOptions } from './clock-sync.js';

export { downloadSink } from './sinks.js';
export type {
  DownloadSinkOptions,
  SessionProgress,
  Sink,
  SinkResult,
  WithdrawalNotice,
} from './sinks.js';
export { httpSink, UploadError } from './http-sink.js';
export type { HttpSinkOptions } from './http-sink.js';
export { listStoredSessions } from './stored.js';
export type { StoredSession } from './stored.js';
export { bundleToZip } from './export/zip.js';
export type { BundleFile, SessionBundle, StreamPart } from './export/bundle.js';

export { MemoryStore } from './store/memory.js';
export { SupersededError } from './store/types.js';
export type { ChunkStore, PersistedState, SessionRecord, StoredChunk } from './store/types.js';

export { MANIFEST_FORMAT, SCHEMA_VERSION } from './manifest.js';
export type {
  ClockAnchor,
  ClockDiscontinuity,
  ClockInfo,
  ClockSegment,
  ColumnInfo,
  ColumnType,
  ConsentDecision,
  ConsentRecord,
  EnvironmentInfo,
  GroupInfo,
  IsoDateTime,
  PrivacyFlags,
  ReferenceClockInfo,
  SensorInfo,
  SessionInfo,
  SessionManifest,
  SessionMs,
  SessionStatus,
  StreamInfo,
  StreamStats,
  StudyInfo,
  ToolkitInfo,
} from './manifest.js';
export { CORE_VERSION } from './version.js';
