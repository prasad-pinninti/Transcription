class PcmFloatProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 2048;
    this.buffer = new Float32Array(this.bufferSize);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const channelData = input[0];
    for (let i = 0; i < channelData.length; i++) {
      this.buffer[this.offset++] = channelData[i];
      if (this.offset >= this.bufferSize) {
        this.flush();
      }
    }
    return true;
  }

  flush() {
    const out = new Float32Array(this.bufferSize);
    let sumSq = 0;
    let peak = 0;

    for (let i = 0; i < this.bufferSize; i++) {
      const s = this.buffer[i];
      out[i] = s;
      sumSq += s * s;
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
    }

    const rms = Math.sqrt(sumSq / this.bufferSize);
    this.port.postMessage(
      {
        samples: out.buffer,
        rms,
        peak,
        sampleRate,
      },
      [out.buffer]
    );
    this.offset = 0;
  }
}

registerProcessor("pcm16-processor", PcmFloatProcessor);
