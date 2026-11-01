export interface PlaybackEvent { stage: string; code: string; enabled: boolean; lip_ready?: boolean; duration_ms?: number; }
interface Options {
  enabled(): boolean; report(event: PlaybackEvent): void; onPlaying(buffer: ArrayBuffer): boolean;
  onStop(): void; onError(code: string): void;
}
interface Environment { audio(): HTMLAudioElement; url(buffer: ArrayBuffer): string; revoke(url: string): void; }
export class AudioPlaybackController {
  private stopActive: (() => void) | null = null;
  constructor(private environment: Environment = { audio: () => new Audio(), url: (buffer) => URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' })), revoke: (url) => URL.revokeObjectURL(url) }) {}
  stop(): void { this.stopActive?.(); }
  async play(base64: string, options: Options): Promise<void> {
    this.stop();
    const report = (stage: string, code = 'OK', extra: Partial<PlaybackEvent> = {}) => options.report({ stage, code, enabled: options.enabled(), ...extra });
    if (!options.enabled()) { report('muted', 'VOICE_DISABLED'); return; }
    let buffer: ArrayBuffer;
    try {
      if (base64.length > 24 * 1024 * 1024) throw new Error('WAV_TOO_LARGE');
      const text = atob(base64); const bytes = new Uint8Array(text.length); for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i); buffer = bytes.buffer;
    } catch { report('error', 'BASE64_INVALID'); options.onError('BASE64_INVALID'); return; }
    await new Promise<void>((resolve) => {
      const audio = this.environment.audio(); const url = this.environment.url(buffer);
      let finished = false; let playing = false;
      const cleanup = (stage: string, code = 'OK') => {
        if (finished) return; finished = true; clearTimeout(timeout);
        audio.removeEventListener('playing', onPlaying); audio.removeEventListener('ended', onEnded); audio.removeEventListener('error', onError); audio.removeEventListener('abort', onAbort);
        audio.pause(); audio.removeAttribute('src'); options.onStop(); this.environment.revoke(url);
        if (this.stopActive === stop) this.stopActive = null;
        report(stage, code); if (stage === 'error') options.onError(code); resolve();
      };
      const stop = () => cleanup('stopped', 'USER_STOP');
      const onPlaying = () => {
        if (finished || playing) return;
        if (!options.enabled()) { cleanup('muted', 'VOICE_DISABLED'); return; }
        playing = true; let lipReady = false;
        try { lipReady = options.onPlaying(buffer); } catch { /* Audible playback continues if a model lacks lip sync. */ }
        report('playing', 'OK', { lip_ready: lipReady, duration_ms: Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : undefined });
      };
      const onEnded = () => cleanup('ended');
      const onError = () => cleanup('error', audio.error?.code === 4 ? 'MEDIA_UNSUPPORTED' : audio.error?.code === 3 ? 'MEDIA_DECODE_ERROR' : 'MEDIA_ERROR');
      const onAbort = () => { if (!finished) cleanup('error', 'UNEXPECTED_ABORT'); };
      const timeout = setTimeout(() => cleanup('error', playing ? 'PLAYBACK_TIMEOUT' : 'PLAY_START_TIMEOUT'), 120000);
      this.stopActive = stop;
      // Attach before setting src. Do not call load() after setting a new source: it can abort the current resource selection.
      audio.addEventListener('playing', onPlaying); audio.addEventListener('ended', onEnded); audio.addEventListener('error', onError); audio.addEventListener('abort', onAbort);
      audio.preload = 'auto'; audio.muted = false; audio.volume = 1;
      report('starting'); audio.src = url;
      if (finished) return;
      try {
        const result = audio.play();
        if (result) void result.catch((error: unknown) => cleanup('error', error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'PLAY_REJECTED'));
      } catch (error) { cleanup('error', error instanceof Error ? error.name : 'PLAY_REJECTED'); }
    });
  }
}
export const localAudioPlayback = new AudioPlaybackController();
