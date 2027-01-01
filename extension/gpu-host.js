// Route transferable ports once at startup. PCM never passes through Chrome's
// JSON messaging or the service worker; the worklet talks to its GPU worker.
export function createGpuHost(controlFor,allowed) {
  const leases=new Map();let queue=Promise.resolve();
  const hostUrl=chrome.runtime.getURL('offscreen.html');
  const bridgeUrl=chrome.runtime.getURL('inference.html');
  const serial=action=>{const next=queue.catch(()=>{}).then(action);queue=next;return next;};
  const contexts=()=>chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[hostUrl]});
  async function ensureHost() {
    if(!(await contexts()).length)await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['WORKERS'],
      justification:'Run the local WebGPU audio separation workers independently of YouTube tab visibility.'});
  }
  function isBridge(sender) {
    return sender.id===chrome.runtime.id && sender.url===bridgeUrl && sender.tab && allowed(sender.tab.url);
  }
  async function release(tabId,sessionId) {
    return serial(async()=>{
      for(const [id,lease] of leases)if(lease.tabId===tabId && (!sessionId || id===sessionId))leases.delete(id);
      if(!(await contexts()).length)return;
      const result=await chrome.runtime.sendMessage({target:'gpu-host',type:'release',tabId,sessionId});
      if(result?.remaining===0 && leases.size===0)await chrome.offscreen.closeDocument();
    });
  }
  self.addEventListener('message',event=>{
    if(event.data?.type!=='gpu-connect' || !event.ports[0])return;
    const port=event.ports[0];
    event.waitUntil(serial(async()=>{
      const id=event.data.sessionId,lease=leases.get(id);
      if(event.source?.url!==bridgeUrl || !lease || Date.now()-lease.created>30000)throw Error('GPU connection expired');
      const control=await controlFor(lease.tabId);
      if(!control || control.activation!==lease.activation || control.documentId!==lease.documentId)throw Error('GPU activation cancelled');
      const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
      const host=clients.find(client=>client.url===hostUrl);
      if(!host)throw Error('GPU host unavailable');
      leases.delete(id);
      host.postMessage({type:'gpu-init',tabId:lease.tabId,sessionId:id},[port]);
    }).catch(error=>{port.postMessage({type:'error',message:error.message});port.close();}));
  });
  return {
    isBridge,
    prepare:sender=>serial(async()=>{
      if(!isBridge(sender))throw Error('Invalid GPU bridge');
      const control=await controlFor(sender.tab.id);
      if(!control?.documentId)throw Error('Vocal removal is not enabled in this document');
      await ensureHost();
      const sessionId=crypto.randomUUID();
      const reserved=await chrome.runtime.sendMessage({target:'gpu-host',type:'reserve',tabId:sender.tab.id,sessionId});
      if(!reserved?.reserved)throw Error('GPU host could not reserve this tab');
      leases.set(sessionId,{tabId:sender.tab.id,activation:control.activation,documentId:control.documentId,created:Date.now()});
      return {sessionId};
    }),
    release,
  };
}
