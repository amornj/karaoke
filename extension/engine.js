// Pure DSP state; also exercised outside Chrome with node --test.
export class StreamEngine {
  constructor({ rate = 44100, seconds = 4, hop = 3, delay = 8, emit = () => {} } = {}) {
    this.rate = rate;
    this.frames = Math.round(rate * seconds);
    this.hop = Math.round(rate * hop);
    this.overlap = this.frames - this.hop;
    this.delay = Math.round(rate * delay);
    this.capacity = this.delay + this.frames + rate;
    this.emit = emit;
    this.capture = [new Float32Array(this.frames), new Float32Array(this.frames)];
    this.dry = [new Float32Array(this.capacity), new Float32Array(this.capacity)];
    this.wet = [new Float32Array(this.capacity), new Float32Array(this.capacity)];
    this.weight = new Float32Array(this.capacity);
    this.active = false;
    this.amount = 1;
    this.reset();
  }

  reset() {
    this.position = 0;
    this.sequence = 0;
    this.failed = false;
    for (const channel of [...this.capture, ...this.dry, ...this.wet]) channel.fill(0);
    this.weight.fill(0);
  }

  accept(sequence, samples) {
    if (samples.length !== this.frames * 2) throw new Error("Invalid processed audio length");
    const start = sequence * this.hop + this.delay;
    if (start < this.position) {
      this.fail("The model missed its playback deadline. Increase the buffer or close other GPU applications.");
      return;
    }
    // Reject unsolicited/future output rather than allowing ring wrap corruption.
    if (sequence >= this.sequence || start + this.frames >= this.position + this.capacity) {
      this.fail("Processed audio is outside the playback buffer.");
      return;
    }
    for (let i = 0; i < this.frames; i++) {
      const slot = (start + i) % this.capacity;
      let weight = 1;
      if (sequence > 0 && i < this.overlap) weight = i / this.overlap;
      if (i >= this.hop) weight = (this.frames - i) / this.overlap;
      this.weight[slot] += weight;
      this.wet[0][slot] += samples[i * 2] * weight;
      this.wet[1][slot] += samples[i * 2 + 1] * weight;
    }
  }

  fail(message) {
    if (!this.failed) {
      this.failed = true;
      this.emit({ type: "error", message });
    }
  }

  process(input, output) {
    const count = output[0].length;
    for (let i = 0; i < count; i++) {
      const left = input[0]?.[i] || 0;
      const right = input[1]?.[i] ?? left;
      if (!this.active) {
        output[0][i] = left;
        output[1][i] = right;
        continue;
      }
      const at = this.position;
      const captureAt = at % this.frames;
      this.capture[0][captureAt] = left;
      this.capture[1][captureAt] = right;
      const future = (at + this.delay) % this.capacity;
      this.dry[0][future] = left;
      this.dry[1][future] = right;
      if (at + 1 === this.sequence * this.hop + this.frames) {
        const samples = new Float32Array(this.frames * 2);
        for (let j = 0; j < this.frames; j++) {
          const slot = (at + 1 - this.frames + j) % this.frames;
          samples[j * 2] = this.capture[0][slot];
          samples[j * 2 + 1] = this.capture[1][slot];
        }
        const sequence = this.sequence++;
        this.emit({ type: "chunk", sequence, samples });
      }
      const slot = at % this.capacity;
      const weight = this.weight[slot];
      if (at >= this.delay && weight < 0.001) this.fail("The local model could not keep up with playback.");
      for (let channel = 0; channel < 2; channel++) {
        const processed = weight ? this.wet[channel][slot] / weight : 0;
        output[channel][i] = this.failed ? 0 : Math.max(-1, Math.min(1,
          processed * this.amount + this.dry[channel][slot] * (1 - this.amount)));
        this.wet[channel][slot] = 0;
        this.dry[channel][slot] = 0;
      }
      this.weight[slot] = 0;
      this.position++;
    }
  }
}
