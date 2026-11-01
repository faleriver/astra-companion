// Local mono PCM capture only. No network, device enumeration or output audio.
class AstraPCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super(); this.buffer = new Float32Array(512); this.offset = 0;
    this.port.onmessage = (event) => {
      if (event.data === 'flush') {
        if (this.offset) this.port.postMessage({ type: 'pcm', samples: this.buffer.slice(0, this.offset) });
        this.offset = 0; this.port.postMessage({ type: 'flushed' });
      }
    };
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (input) for (let i = 0; i < input.length; i += 1) {
      this.buffer[this.offset++] = input[i];
      if (this.offset === this.buffer.length) {
        this.port.postMessage({ type: 'pcm', samples: this.buffer }, [this.buffer.buffer]);
        this.buffer = new Float32Array(512); this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('astra-pcm', AstraPCMProcessor);
