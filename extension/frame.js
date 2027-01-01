if (parent !== window) {
  let sessionId;
  window.addEventListener("message", async event => {
    if (event.source !== parent || event.origin !== "https://www.youtube.com" || !event.ports[0]) return;
    const port = event.ports[0];
    try {
      const prepared=await chrome.runtime.sendMessage({type:'gpu-prepare'});
      if(!prepared?.ok)throw Error(prepared?.error || 'GPU host could not start');
      sessionId=prepared.sessionId;
      const registration=await navigator.serviceWorker.ready;
      registration.active.postMessage({type:'gpu-connect',sessionId},[port]);
    } catch(error) {port.postMessage({type:'error',message:error.message});}
  }, { once: true });
  window.addEventListener('pagehide',()=>{
    if(sessionId)chrome.runtime.sendMessage({type:'gpu-release',sessionId}).catch(()=>{});
  },{once:true});
}
