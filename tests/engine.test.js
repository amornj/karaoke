import test from "node:test";
import assert from "node:assert/strict";
import { StreamEngine } from "../extension/engine.js";
import { pcmPacket, readPacket, toBase64, fromBase64, FRAMES } from "../extension/codec.js";

test("overlap-add produces continuous delayed audio across ring wraps", () => {
  const pending = [];
  const engine = new StreamEngine({ rate: 10, delay: 8, emit: event => pending.push(event) });
  engine.active = true;
  const history = [];
  for (let position = 0; position < 500; position++) {
    const input = Math.sin(position * 0.31) * 0.2;
    history.push(input);
    const output = [new Float32Array(1), new Float32Array(1)];
    engine.process([Float32Array.of(input), Float32Array.of(-input)], output);
    while (pending.length) {
      const event = pending.shift();
      assert.equal(event.type, "chunk");
      // An identity model reveals timing and crossfade discontinuities exactly.
      engine.accept(event.sequence, event.samples);
    }
    const expected = position >= 80 ? history[position - 80] : 0;
    assert.ok(Math.abs(output[0][0] - expected) < 1e-6, `position ${position}`);
    assert.ok(Math.abs(output[1][0] + expected) < 1e-6, `right position ${position}`);
  }
});

test("late inference is surfaced and a reset cannot replay buffered sound", () => {
  const events = [];
  const engine = new StreamEngine({ rate: 10, delay: 8, emit: event => events.push(event) });
  engine.active = true;
  for (let i = 0; i < 81; i++) engine.process([Float32Array.of(0.2)], [new Float32Array(1), new Float32Array(1)]);
  assert.equal(events.filter(e => e.type === "error").length, 1);
  engine.reset();
  const output = [new Float32Array(1), new Float32Array(1)];
  engine.process([Float32Array.of(0)], output);
  assert.equal(output[0][0], 0);
  engine.active = false;
  engine.process([Float32Array.of(0.3)], output);
  assert.ok(Math.abs(output[0][0] - 0.3) < 1e-6);
});

test("short-context stream starts in 60 ms and plays continuously at 100 ms", () => {
  const pending = [];
  const rate = 1000;
  const engine = new StreamEngine({ rate, delay: 0.1, realtime: true, emit: e => pending.push(e) });
  engine.active = true;
  const history = [];
  for (let position = 0; position < 2000; position++) {
    const value = Math.sin(position * 0.11) * 0.2;
    history.push(value);
    const output = [new Float32Array(1), new Float32Array(1)];
    engine.process([Float32Array.of(value)], output);
    while (pending.length) {
      const event = pending.shift();
      assert.equal(event.type, "chunk");
      if (event.sequence === 0) assert.equal(position, 59);
      assert.equal(event.samples.length, (event.sequence === 0 ? 60 : 40) * 2);
      const crop = new Float32Array(engine.frames * 2);
      for (let i = 0; i < engine.frames; i++) {
        crop[i * 2] = crop[i * 2 + 1] = history[event.sequence * engine.hop + i];
      }
      engine.accept(event.sequence, crop);
    }
    const expected = position >= 100 ? history[position - 100] : 0;
    assert.ok(Math.abs(output[0][0] - expected) < 1e-6, `position ${position}`);
  }
});

test("vocal amount blends the delayed original with the separated result", () => {
  let engine;
  engine = new StreamEngine({ rate: 10, delay: 8, emit: event => {
    if (event.type === "chunk") engine.accept(event.sequence, event.samples.fill(0));
  } });
  engine.active = true;
  engine.amount = 0.75;
  const output = [new Float32Array(1), new Float32Array(1)];
  for (let i = 0; i < 100; i++) engine.process([Float32Array.of(0.4)], output);
  assert.ok(Math.abs(output[0][0] - 0.1) < 1e-6);
});

test("stereo PCM envelope round trips and rejects a mismatched response", () => {
  const samples = new Float32Array(FRAMES * 2);
  samples[0] = -1;
  samples[1] = 0.25;
  samples[2] = 1;
  samples[3] = NaN;
  const packet = fromBase64(toBase64(pcmPacket(19, samples)));
  const result = readPacket(packet, 19);
  assert.equal(result[0], -1);
  assert.equal(result[1], 0.25);
  assert.equal(result[2], 32767 / 32768);
  assert.equal(result[3], 0);
  assert.throws(() => readPacket(packet, 20), /Invalid response/);
});
