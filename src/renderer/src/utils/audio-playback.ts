import { parseWavPCM, type WavPCM } from './wav-pcm';

export interface PlaybackEvent { stage: string; code: string; enabled: boolean; lip_ready?: boolean; duration_ms?: number; }
interface Options {
  enabled(): boolean; report(event: PlaybackEvent): void; onPlaying(buffer: ArrayBuffer): boolean;
  onStop(): void; onError(code: string): void;
}
interface Environment { audio(): HTMLAudioElement; url(buffer: ArrayBuffer): string; revoke(url: string): void; }
export class AudioPlaybackController {
  private stopActive: (() => void) | null = null;
  private speaking: { audio: HTMLAudioElement; pcm: WavPCM } | null = null;
  constructor(private environment: Environment = { audio: () => new Audio(), url: (buffer) => URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' })), revoke: (url) => URL.revokeObjectURL(url) }) {}
  stop(): void { this.stopActive?.(); }
  getRms(): number {
    const source = this.speaking;
    if (!source || source.audio.paused || source.audio.ended) return 0;
    const { sampleRate, samples, channels } = source.pcm;
    const start = Math.floor(source.audio.currentTime * sampleRate);
    if (!Number.isFinite(start) || start < 0 || start >= samples) return 0;
    const end = Math.min(samples, start + Math.round(sampleRate * .02));
    let energy = 0;
    for (const channel of channels) for (let index = start; index < end; index += 1) {
      const amplitude = channel[index];
      energy += amplitude * amplitude;
    }
    return Math.sqrt(energy / ((end - start) * channels.length));
  }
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
        if (this.stopActive === stop) { this.stopActive = null; this.speaking = null; }
        audio.pause(); audio.removeAttribute('src'); options.onStop(); this.environment.revoke(url);
        report(stage, code); if (stage === 'error') options.onError(code); resolve();
      };
      const stop = () => cleanup('stopped', 'USER_STOP');
      const onPlaying = () => {
        if (finished || playing) return;
        if (!options.enabled()) { cleanup('muted', 'VOICE_DISABLED'); return; }
        playing = true; let lipReady = false;
        try { this.speaking = { audio, pcm: parseWavPCM(buffer) }; } catch { /* PCM sampling is optional for audio playback. */ }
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
