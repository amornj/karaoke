// Mel-Band RoFormer's centered, unnormalized Hann STFT. No audio is fetched.
export function createSpectral({ frames=70, block=4410, fade=882, reserve=882, lookahead=882 } = {}) {
  const size=2048, bins=1025, hop=441, length=(frames-1)*hop;
  const output=block+fade+reserve, start=length-lookahead-output;
  if (start<0) throw Error("Window is shorter than the output and lookahead");
  const hann=Float32Array.from({length:size},(_,i)=>Math.sin(Math.PI*i/size)**2);
  const cosine=Float32Array.from(hann,(_,i)=>Math.cos(2*Math.PI*i/size));
  const sine=Float32Array.from(hann,(_,i)=>Math.sin(2*Math.PI*i/size));
  function fft(re,im,inverse=false) {
    for(let i=1,j=0;i<size;i++) {
      let bit=size>>1;
      while(j&bit){j^=bit;bit>>=1;} j^=bit;
      if(i<j){const r=re[i],v=im[i];re[i]=re[j];im[i]=im[j];re[j]=r;im[j]=v;}
    }
    for(let half=1;half<size;half*=2) {
      const stride=size/(2*half);
      for(let base=0;base<size;base+=2*half)for(let k=0;k<half;k++) {
        const i=base+k,j=i+half,c=cosine[k*stride],s=sine[k*stride]*(inverse?1:-1);
        const r=c*re[j]-s*im[j],v=s*re[j]+c*im[j];
        re[j]=re[i]-r;im[j]=im[i]-v;re[i]+=r;im[i]+=v;
      }
    }
  }
  function analyze(audio) {
    const re=new Float32Array(size), im=new Float32Array(size);
    const spectrum=new Float32Array(4*bins*frames);
    for(let c=0;c<2;c++)for(let t=0;t<frames;t++) {
      for(let j=0;j<size;j++) {
        const at=t*hop-size/2+j;
        const index=at<0?-at:at>=length?2*length-2-at:at;
        re[j]=audio[c*length+index]*hann[j];
      }
      im.fill(0);fft(re,im);
      for(let k=0;k<bins;k++) {
        const slot=(2*c*bins+k)*frames+t;
        spectrum[slot]=re[k];spectrum[slot+bins*frames]=im[k];
      }
    }
    return spectrum;
  }
  // Stereo interleaved backing, cropped before the model's right context.
  function subtract(audio,spectrum) {
    const result=new Float32Array(output*2), weights=new Float32Array(output);
    const re=new Float32Array(size),im=new Float32Array(size);
    for(let c=0;c<2;c++) {
      for(let t=0;t<frames;t++) {
        const offset=t*hop-size/2-start;
        if(offset+size<=0 || offset>=output)continue;
        for(let k=0;k<bins;k++) {
          const index=(2*c*bins+k)*frames+t;
          re[k]=spectrum[index];im[k]=spectrum[index+bins*frames];
          if(k && k<size/2){re[size-k]=re[k];im[size-k]=-im[k];}
        }
        fft(re,im,true);
        for(let j=Math.max(0,-offset);j<Math.min(size,output-offset);j++) {
          result[2*(offset+j)+c]+=re[j]*hann[j]/size;
          if(!c)weights[offset+j]+=hann[j]**2;
        }
      }
      for(let i=0;i<output;i++) result[2*i+c]=audio[c*length+start+i]-result[2*i+c]/weights[i];
    }
    return result;
  }
  async function separate(ort,session,audio) {
    const result=await session.run({spectrum:new ort.Tensor("float32",analyze(audio),[1,4,bins,frames])});
    return subtract(audio,result.vocals.data);
  }
  return {length,block,fade,reserve,lookahead,output,start,frames,bins,analyze,subtract,separate};
}

const config=createSpectral({frames:70});
export const LENGTH=config.length, BLOCK=config.block, FADE=config.fade, OUTPUT=config.output, LOOKAHEAD=config.lookahead;
export const analyze=config.analyze, subtract=config.subtract, separate=config.separate;
