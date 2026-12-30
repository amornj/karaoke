if (parent !== window) {
  window.addEventListener("message", event => {
    if (event.source !== parent || event.origin !== "https://www.youtube.com" || !event.ports[0]) return;
    const port = event.ports[0];
    const worker = new Worker("./inference.js", { type: "module" });
    worker.postMessage("init", [port]);
    window.addEventListener("pagehide", () => worker.terminate(), { once: true });
  }, { once: true });
}
