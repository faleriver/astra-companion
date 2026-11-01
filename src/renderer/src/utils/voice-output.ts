// A fresh launch is silent. Desktop settings arrive from authenticated Core state.
let enabled = false;
export const voiceOutputEnabled = () => enabled;
export function setVoiceOutputEnabled(value: boolean): void {
  const changed = enabled !== value;
  enabled = value;
  if (changed) window.dispatchEvent(new CustomEvent('astra-voice-output', { detail: value }));
  if (!value && changed) window.dispatchEvent(new Event('astra-mute-audio'));
}
