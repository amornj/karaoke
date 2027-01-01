import { LENGTH, BLOCK, FADE, OUTPUT, LOOKAHEAD } from "./spectral.js";

// Hidden-tab transitions produced a 186 ms inference spike on the test GPU.
// Keep one fixed buffer with room for that burst instead of rebuffering live.
export const DELAY = 15488;

// Pick a single sample delay before connecting the processor. No rebuffering
// or moving playback boundaries when an individual window takes longer.
export function bufferFor(ms) {
  return Math.max(DELAY, 128*Math.ceil((OUTPUT+LOOKAHEAD+(ms+22)*44.1)/128));
}

// The worklet owns the sample clock. Only AI output for the corresponding
// input window can enter playback. Late windows expire without resetting time.
export class StreamEngine {
  constructor({ emit, delay = DELAY }) {
    this.delay = delay;
    this.emit = emit;
    this.capture = new Float32Array(LENGTH*2);
    this.original = new Float32Array(this.delay*2);
    this.wet = new Float32Array(this.delay*2);
    this.weights = new Float32Array(this.delay);
    this.amount = 1;
    this.reset();
  }

  reset() {
    this.position = this.sequence = this.missed = this.frames = 0;
    this.underrunSamples = this.thinSamples = 0;
    this.lastAccepted = -1;
    this.capture.fill(0);
    this.wet.fill(0);
    this.original.fill(0);
    this.weights.fill(0);
  }

  accept(sequence, samples) {
    const start = sequence*BLOCK + this.delay;
    const skip = Math.max(0, this.position - start);
    if (!Number.isInteger(sequence) || sequence <= this.lastAccepted || sequence >= this.sequence ||
        skip >= BLOCK || samples.length !== 2*OUTPUT) return;
    this.lastAccepted = sequence;
    for (let i = skip; i < OUTPUT; i++) {
      const slot = (start+i) % this.delay;
      const previous = this.weights[slot];
      const remaining = Math.min(1, (OUTPUT-i)/FADE);
      // Replace the previous forecast gradually. When a result is late,
      // the preceding AI estimate has already covered part of this hop.
      const blend = previous ? Math.min(1, (i-skip)/FADE) : skip ? Math.min(1,(i-skip)/128) : 1;
      this.weights[slot] = previous*(1-blend) + blend*remaining;
      for (let c=0; c<2; c++) {
        const index = 2*slot+c;
        this.wet[index] = this.wet[index]*(1-blend) + samples[2*i+c]*blend*remaining;
      }
    }
  }

  analyze() {
    const samples = new Float32Array(2*LENGTH);
    const offset = this.position % LENGTH;
    for (let c = 0; c < 2; c++) {
      const base = c*LENGTH;
      samples.set(this.capture.subarray(base+offset, base+LENGTH), base);
      samples.set(this.capture.subarray(base,base+offset), base+LENGTH-offset);
    }
    this.emit({ type: "chunk", sequence: this.sequence++, samples });
  }

  process(input, output) {
    for (let i = 0; i < output[0].length; i++) {
      const left = input[0]?.[i] ?? 0;
      const right = input[1]?.[i] ?? left;
      const slot = this.position % this.delay;
      if (this.position >= this.delay && (this.position - this.delay) % BLOCK === 0) {
        if (!this.weights[(slot + FADE) % this.delay] || this.lastAccepted < this.frames) this.missed++;
        if (++this.frames % 10 === 0) this.emit({ type: "stats", frames: this.frames, missed: this.missed,
          underrunSamples: this.underrunSamples, thinSamples: this.thinSamples });
      }
      if (this.position >= this.delay) {
        if (!this.weights[slot]) this.underrunSamples++;
        else if (this.weights[slot] < .95) this.thinSamples++;
      }
      for (let c = 0; c < 2; c++) {
        const index = 2*slot+c;
        // Missing AI samples fade to silence at the overlap edge. Only the
        // user's explicit mix setting can admit the original voice.
        const value = this.wet[index]*this.amount + this.original[index]*(1-this.amount);
        output[c][i] = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
        this.wet[index] = 0;
        this.original[index] = this.capture[c*LENGTH + this.position % LENGTH] = c ? right : left;
      }
      this.weights[slot] = 0;
      if (++this.position === this.sequence*BLOCK + OUTPUT + LOOKAHEAD) this.analyze();
    }
  }
}
