import { StreamEngine } from "./engine.js";

class KaraokeProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.engine = new StreamEngine({ delay: options.processorOptions.delay, profile: options.processorOptions.profile, emit: event => {
      this.port.postMessage({ ...event, epoch: this.epoch }, event.samples ? [event.samples.buffer] : []);
    } });
    this.paused = true;
    this.port.onmessage = ({ data }) => {
      if (data.type === "pause") {
        this.epoch = data.epoch;
        this.engine.reset();
        this.paused = true;
      } else if (data.type === "reset") {
        this.paused = false;
        this.epoch = data.epoch;
        this.engine.reset();
        this.engine.amount = data.amount;
      } else if (data.type === "mix") {
        this.engine.amount = data.amount;
      } else if (data.epoch === this.epoch && data.type === "result") {
        this.engine.accept(data.sequence, data.samples);
      }
    };
  }

  process(inputs, outputs) {
    if (!this.paused) this.engine.process(inputs[0] || [], outputs[0]);
    return true;
  }
}
registerProcessor("local-karaoke", KaraokeProcessor);
