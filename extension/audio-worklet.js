import { StreamEngine } from "./engine.js";

class KaraokeProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.epoch = 0;
    this.engine = new StreamEngine({ rate: sampleRate, delay: options.processorOptions.delay,
      emit: message => {
        const transfer = message.samples ? [message.samples.buffer] : [];
        this.port.postMessage({ ...message, epoch: this.epoch }, transfer);
      } });
    this.port.onmessage = ({ data }) => {
      if (data.type === "reset") {
        this.epoch = data.epoch;
        this.engine.reset();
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
