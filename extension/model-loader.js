// All model bytes are bundled locally. Validate every part before GPU startup.
export async function loadWeights() {
  const manifestResponse=await fetch(new URL("./model.json",import.meta.url));
  if(!manifestResponse.ok)throw Error("Missing bundled model manifest. Reinstall the complete extension folder.");
  const manifest=await manifestResponse.json();
  if(manifest.format!==1 || !Array.isArray(manifest.parts) || manifest.bytes<=0)throw Error("Invalid model manifest");
  // Retain the assembled model and one temporary part, rather than all six
  // temporary parts plus another complete copy on machines with limited RAM.
  const result=new Uint8Array(manifest.bytes);
  let offset=0;
  for(const part of manifest.parts) {
    const response=await fetch(new URL(part.file,import.meta.url));
    if(!response.ok)throw Error("Missing model part. Reinstall the complete extension folder.");
    const data=await response.arrayBuffer();
    if(data.byteLength!==part.bytes)throw Error("Incomplete model part. Reinstall the complete extension folder.");
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),x=>x.toString(16).padStart(2,"0")).join("");
    if(hash!==part.sha256)throw Error("Model file verification failed. Reinstall the complete extension folder.");
    result.set(new Uint8Array(data),offset);
    offset+=data.byteLength;
  }
  if(offset!==result.length)throw Error("Incomplete model");
  return result;
}
