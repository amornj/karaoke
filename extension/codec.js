export const RATE = 44100;
export const FRAMES = RATE * 4;

export function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text) {
  return Uint8Array.from(atob(text), c => c.charCodeAt(0));
}

export function pcmPacket(sequence, samples) {
  if (samples.length !== FRAMES * 2) throw new Error("Invalid audio window");
  const bytes = new Uint8Array(16 + samples.length * 2);
  bytes.set([75, 65, 82, 49]);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, sequence, true);
  view.setUint32(8, RATE, true);
  view.setUint32(12, FRAMES, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Number.isFinite(samples[i]) ? samples[i] : 0;
    view.setInt16(16 + i * 2, Math.round(Math.max(-1, Math.min(32767 / 32768, x)) * 32768), true);
  }
  return bytes;
}

export function readPacket(bytes, sequence) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length !== 16 + FRAMES * 4 || view.getUint32(0, false) !== 0x4b415231 ||
      view.getUint32(4, true) !== sequence || view.getUint32(8, true) !== RATE ||
      view.getUint32(12, true) !== FRAMES) throw new Error("Invalid response from local model");
  const samples = new Float32Array(FRAMES * 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(16 + i * 2, true) / 32768;
  return samples;
}
