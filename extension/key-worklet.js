import { fft } from "./pitch-fft.js";

// Streaming phase vocoder for players whose worklets restrict WebAssembly.
// Follow the phase of nearby peaks, then compensate the spectral envelope.
const N = 4096, H = 512, bins = N/2;
const win = Float32Array.from({length:N}, (_, i) => Math.sin(Math.PI*i/N));
const tau = 2*Math.PI;
class Voice {
  constructor() {
    this.input = new Float32Array(N);
    this.output = new Float32Array(N);
    this.r = new Float32Array(N);
    this.i = new Float32Array(N);
    this.phase = new Float64Array(bins);
    this.delta = new Float64Array(bins);
    this.mag = new Float32Array(bins);
    this.env = new Float32Array(bins+1);
  }

  render(at, ratio, preserve) {
    const { r, i, mag, phase, delta, env } = this;
    for (let n=0; n<N; n++) r[n] = this.input[(at+n)%N] * win[n];
    i.fill(0);
    fft(r,i);
    for (let k=0; k<bins; k++) {
      const current = Math.atan2(i[k],r[k]);
      const expected = k*tau*H/N;
      const deviation = current-phase[k]-expected;
      const advance = expected+deviation-tau*Math.round(deviation/tau);
      delta[k] = (delta[k] + advance*(ratio-1)) % tau;
      phase[k] = current;
      mag[k] = Math.sqrt(r[k]*r[k] + i[k]*i[k]);
      env[k+1] = env[k]+mag[k];
    }
    r.fill(0);
    i.fill(0);
    const envelope = k => env[Math.min(bins,k+16)]-env[Math.max(0,k-16)];
    for (let k=1; k<bins; k++) {
      const j = Math.round(k*ratio);
      if (j <= 0 || j >= bins) continue;
      let peak = k;
      for (let b = Math.max(1,k-3); b<=Math.min(bins-1,k+3); b++) {
        if (mag[b] > mag[peak]) peak = b;
      }
      const theta = phase[k]+delta[peak];
      const level = mag[k]*(preserve ? Math.min(3,envelope(j)/(envelope(k)+1e-7)) : 1);
      r[j] += level*Math.cos(theta);
      i[j] += level*Math.sin(theta);
    }
    for (let k=1; k<bins; k++) { r[N-k] = r[k]; i[N-k] = -i[k]; }
    fft(r,i,true);
    for (let j=0; j<N; j++) this.output[(at+j)%N] += r[j]*win[j]/(4*N);
  }
}

class KeyProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.channels = [new Voice(), new Voice()];
    this.at = 0;
    this.ratio = 1;
    this.port.onmessage = ({data}) => {
      this.ratio = 2**(data.semitones/12);
      this.preserve = data.formantCompensation;
    };
  }

  process([input],[output]) {
    for (let j=0; j<output[0].length; j++) {
      for (let c=0; c<2; c++) {
        const voice = this.channels[c];
        voice.input[this.at] = input[c]?.[j] ?? input[0]?.[j] ?? 0;
        output[c][j] = voice.output[this.at];
        voice.output[this.at] = 0;
      }
      this.at = (this.at+1)%N;
      if (this.at%H === 0) for (const voice of this.channels) voice.render(this.at,this.ratio,this.preserve);
    }
    return true;
  }
}
registerProcessor("karaoke-key",KeyProcessor);
