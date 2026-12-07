// node:worker_threads for the Android build. The catalogue worker (big JSON and
// XMLTV parsing) runs in the page itself: a Web Worker's requests can't go through
// the app's network proxy. Its work is mostly network and streamed parsing, so the
// page stays responsive between chunks.
const listeners = () => ({ message: new Set(), error: new Set(), exit: new Set() });

class Port {
  constructor() {
    this.l = listeners();
    this.peer = null;
  }
  on(ev, cb) {
    this.l[ev]?.add(cb);
    return this;
  }
  off(ev, cb) {
    this.l[ev]?.delete(cb);
    return this;
  }
  emit(ev, v) {
    for (const cb of this.l[ev] || []) cb(v);
  }
  postMessage(msg) {
    const peer = this.peer;
    setTimeout(() => peer?.emit('message', msg), 0);
  }
}

export const parentPort = new Port();
let loaded = null;

export class Worker extends Port {
  constructor() {
    super();
    this.peer = parentPort;
    parentPort.peer = this;
    loaded ??= import('../../../electron/workers/catalog-worker.js');
    loaded.catch((e) => this.emit('error', e));
  }
  postMessage(msg) {
    loaded.then(() => super.postMessage(msg));
  }
  terminate() {
    this.emit('exit', 0);
  }
}
export const isMainThread = true;
export default { Worker, parentPort, isMainThread };
