import type { PlaybackEvent } from './audio-playback';

const stages = new Set(['starting', 'playing', 'ended', 'stopped', 'muted', 'error']);
const codes = new Set(['OK', 'VOICE_DISABLED', 'BASE64_INVALID', 'MEDIA_UNSUPPORTED', 'MEDIA_DECODE_ERROR', 'MEDIA_ERROR', 'UNEXPECTED_ABORT', 'PLAYBACK_TIMEOUT', 'PLAY_START_TIMEOUT', 'USER_STOP', 'PLAY_REJECTED', 'NotAllowedError', 'NotSupportedError', 'AbortError', 'InvalidStateError', 'SecurityError', 'TypeError']);
export interface AudioDiagnosticState {
  stage: string; code: string; enabled: boolean; lipReady: boolean; playingCount: number; endedCount: number;
}
export const initialAudioDiagnosticState: AudioDiagnosticState = { stage: 'idle', code: 'OK', enabled: false, lipReady: false, playingCount: 0, endedCount: 0 };

// Passive metadata only: no transcript, WAV, model internals or playback controls.
export function publishAudioDiagnostic(target: Pick<HTMLElement, 'setAttribute'>, previous: AudioDiagnosticState, event: PlaybackEvent): AudioDiagnosticState {
  const stage = stages.has(event.stage) ? event.stage : 'error';
  const next = {
    stage, code: codes.has(event.code) ? event.code : 'UNKNOWN_ERROR', enabled: event.enabled === true,
    lipReady: stage === 'starting' ? false : typeof event.lip_ready === 'boolean' ? event.lip_ready : previous.lipReady,
    playingCount: previous.playingCount + Number(stage === 'playing'),
    endedCount: previous.endedCount + Number(stage === 'ended'),
  };
  const attributes = { stage: next.stage, code: next.code, enabled: String(next.enabled), 'lip-ready': String(next.lipReady), 'playing-count': String(next.playingCount), 'ended-count': String(next.endedCount) };
  for (const [name, value] of Object.entries(attributes)) target.setAttribute(`data-astra-audio-${name}`, value);
  return next;
}

let state = initialAudioDiagnosticState;
export function reportAudioDiagnostic(event: PlaybackEvent): void {
  state = publishAudioDiagnostic(document.documentElement, state, event);
  void window.astra?.reportAudioStatus(event);
}
