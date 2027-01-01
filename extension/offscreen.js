const sessions=new Map();
function stop(tabId,sessionId) {
  const entry=sessions.get(tabId);
  if(entry && (!sessionId || entry.id===sessionId)) {
    entry.worker?.terminate();sessions.delete(tabId);
  }
}
navigator.serviceWorker.addEventListener('message',event=>{
  if(event.data?.type!=='gpu-init' || event.source?.scriptURL!==chrome.runtime.getURL('background.js') || !event.ports[0])return;
  const {tabId,sessionId}=event.data,port=event.ports[0];
  const entry=sessions.get(tabId);
  // Reserve before transferring a port. Release cancels the reservation too,
  // so a delayed init cannot recreate a worker after Stop or tab closure.
  if(entry?.id!==sessionId || entry.worker){port.close();return;}
  const worker=new Worker('./inference.js',{type:'module'});
  entry.worker=worker;
  worker.postMessage('init',[port]);
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id || message.target!=='gpu-host')return;
  if(message.type==='reserve') {
    stop(message.tabId);
    sessions.set(message.tabId,{id:message.sessionId});
    respond({reserved:true});
  } else if(message.type==='release') {
    stop(message.tabId,message.sessionId);
    respond({remaining:sessions.size});
  }
});
window.addEventListener('pagehide',()=>{for(const entry of sessions.values())entry.worker?.terminate();});
