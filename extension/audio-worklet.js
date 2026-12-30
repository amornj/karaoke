import { StreamEngine } from "./engine.js";

class KaraokeProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.epoch = 0;
    this.emit = message => {
        const transfer = message.samples ? [message.samples.buffer] : [];
        this.port.postMessage({ ...message, epoch: this.epoch }, transfer);
    };
    this.engine = new StreamEngine({ rate: sampleRate, ...options.processorOptions, emit: this.emit });
    this.port.onmessage = ({ data }) => {
      if (data.type === "reset") {
        this.epoch = data.epoch;
        if (this.engine.delay !== Math.round(data.delay * sampleRate)) {
          this.engine = new StreamEngine({ rate: sampleRate, delay: data.delay, realtime: data.realtime, emit: this.emit });
        } else this.engine.reset();
        this.engine.active = data.active;
        this.engine.amount = data.amount;
      } else if (data.type === "result" && data.epoch === this.epoch) {
        this.engine.accept(data.sequence, data.samples);
      } else if (data.type === "amount") this.engine.amount = data.amount;
    };
  }

  process(inputs, outputs) {
    this.engine.process(inputs[0] || [], outputs[0]);
    return true;
  }
}
registerProcessor("local-karaoke", KaraokeProcessor);
