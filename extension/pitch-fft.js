// 4096-point FFT used by the pitch worklet.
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


