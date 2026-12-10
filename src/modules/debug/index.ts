// Debug — record / replay / ghost. A consumer of Lara's tap and public API; Lara never imports it.
export { DebugSession, type DebugSessionDeps } from '@/modules/debug/DebugSession';
export { Recorder, type RecordingContext } from '@/modules/debug/Recorder';
export { Replay, runRecording, DIVERGE_EPS } from '@/modules/debug/Replay';
export { Ghost, type GhostRig, type GhostDeps } from '@/modules/debug/Ghost';
export { COLS, encodeInput, decodeInput, type RecFile } from '@/modules/debug/format';
