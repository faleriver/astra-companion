export interface WavPCM { channels: Float32Array[]; sampleRate: number; samples: number; bits: number; }
export function parseWavPCM(buffer: ArrayBuffer): WavPCM {
  if (buffer.byteLength < 44 || buffer.byteLength > 16 * 1024 * 1024) throw new Error('WAV_SIZE_INVALID');
  const view = new DataView(buffer);
  const text = (offset: number) => String.fromCharCode(...new Uint8Array(buffer, offset, 4));
  if (text(0) !== 'RIFF' || text(8) !== 'WAVE') throw new Error('WAV_SIGNATURE_INVALID');
  let format = 0; let channels = 0; let sampleRate = 0; let bits = 0; let dataOffset = -1; let dataSize = 0;
  for (let offset = 12; offset + 8 <= buffer.byteLength;) {
    const size = view.getUint32(offset + 4, true); const begin = offset + 8;
    if (begin + size > buffer.byteLength) throw new Error('WAV_CHUNK_INVALID');
    const id = text(offset);
    if (id === 'fmt ') {
      if (size < 16) throw new Error('WAV_FORMAT_INVALID');
      format = view.getUint16(begin, true); channels = view.getUint16(begin + 2, true); sampleRate = view.getUint32(begin + 4, true); bits = view.getUint16(begin + 14, true);
    }
    if (id === 'data') { dataOffset = begin; dataSize = size; }
    offset = begin + size + (size % 2);
  }
  if (format !== 1 || ![1, 2].includes(channels) || ![8, 16, 24].includes(bits) || sampleRate < 8000 || sampleRate > 96000 || dataOffset < 0) throw new Error('WAV_UNSUPPORTED');
  const bytes = bits / 8; const samples = dataSize / (channels * bytes);
  if (!Number.isInteger(samples) || samples < 1 || samples > sampleRate * 120) throw new Error('WAV_DURATION_INVALID');
  const pcm = Array.from({ length: channels }, () => new Float32Array(samples));
  for (let index = 0; index < samples; index += 1) for (let channel = 0; channel < channels; channel += 1) {
    const offset = dataOffset + (index * channels + channel) * bytes; let value: number;
    if (bits === 8) value = (view.getUint8(offset) - 128) / 128;
    else if (bits === 16) value = view.getInt16(offset, true) / 32768;
    else { let raw = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16); if (raw & 0x800000) raw -= 0x1000000; value = raw / 8388608; }
    pcm[channel][index] = value;
  }
  return { channels: pcm, sampleRate, samples, bits };
}
