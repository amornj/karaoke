// Match HTDemucs' centered, normalized STFT and overlap-add inverse.
export const LENGTH = 16384;
const SIZE = 4096;
const hann = Float32Array.from({ length: SIZE }, (_, i) => Math.sin(Math.PI*i/SIZE)**2);
const cos = Float32Array.from(hann, (_, i) => Math.cos(2 * Math.PI * i / SIZE));
const sin = Float32Array.from(hann, (_, i) => Math.sin(2 * Math.PI * i / SIZE));

export function fft(re, im, inverse = false) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
    if (i < j) {
      const r = re[i], v = im[i];
      re[i] = re[j]; im[i] = im[j];
      re[j] = r; im[j] = v;
    }
  }
  for (let half = 1; half < SIZE; half *= 2) {
    const stride = SIZE / (2 * half);
    for (let base = 0; base < SIZE; base += 2 * half) {
      for (let k = 0; k < half; k++) {
        const i = base + k, j = i + half;
        const c = cos[k * stride], s = sin[k * stride] * (inverse ? 1 : -1);
        const r = c * re[j] - s * im[j], v = s * re[j] + c * im[j];
        re[j] = re[i] - r; im[j] = im[i] - v;
        re[i] += r; im[i] += v;
      }
    }
  }
}


const BINS = SIZE/2, FRAMES = LENGTH/1024;
export const BLOCK = 5120;
export const FADE = 1024;
// The last 1024 predictions act as insurance against a late following hop.
// At normal speed only the better contextualized interior enters playback.
export const RESERVE = 1024;
export const OUTPUT = BLOCK + FADE + RESERVE;

export function analyze(audio) {
  const re = new Float32Array(SIZE), im = new Float32Array(SIZE);
  const spectrum = new Float32Array(4*BINS*FRAMES);
  for (let c = 0; c < 2; c++) {
    for (let t = 0; t < FRAMES; t++) {
      for (let j = 0; j < SIZE; j++) {
        const at = t*1024 - 1536 + j;
        const index = at < 0 ? -at : at >= LENGTH ? 2*LENGTH-2-at : at;
        re[j] = audio[c*LENGTH + index] * hann[j] / 64;
      }
      im.fill(0);
      fft(re, im);
      for (let k = 0; k < BINS; k++) {
        const slot = (2*c*BINS+k)*FRAMES+t;
        spectrum[slot] = re[k];
        spectrum[slot+BINS*FRAMES] = im[k];
      }
    }
  }
  return spectrum;
}

export function subtract(audio, wave, spectrum) {
  const re = new Float32Array(SIZE), im = new Float32Array(SIZE);
  const out = new Float32Array((OUTPUT)*2);
  const start = LENGTH - OUTPUT;
  for (let c = 0; c < 2; c++) {
    for (let j = 0; j < OUTPUT; j++) {
      const index = c*LENGTH + start+j;
      out[2*j+c] = audio[index] - wave[index];
    }
    for (let t = 0; t < FRAMES; t++) {
      const offset = t*1024 - 1536 - start;
      if (offset + SIZE <= 0 || offset >= OUTPUT) continue;
      re[BINS] = im[BINS] = 0;
      for (let k = 0; k < BINS; k++) {
        const index = (2*c*BINS+k)*FRAMES+t;
        re[k] = spectrum[index];
        im[k] = spectrum[index+BINS*FRAMES];
        if (k) { re[SIZE-k] = re[k]; im[SIZE-k] = -im[k]; }
      }
      fft(re, im, true);
      for (let j = Math.max(0,-offset); j < Math.min(SIZE, OUTPUT-offset); j++) {
        out[2*(offset+j)+c] -= re[j]*hann[j]/96;
      }
    }
  }
  return out;
}

export async function separate(ort, session, audio) {
  const result = await session.run({
    audio: new ort.Tensor("float32", audio, [1,2,LENGTH]),
    spectrum: new ort.Tensor("float32", analyze(audio), [1,4,BINS,FRAMES]),
  });
  return subtract(audio, result.wave.data, result.spec.data);
}
