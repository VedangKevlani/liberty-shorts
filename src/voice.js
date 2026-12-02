// Client for the Kokoro worker: one sentence at a time, in order.
import { workerUrl } from "./paths.js";
export const VOICES = {
  af_heart: "Heart (US)", am_michael: "Michael (US)", bf_emma: "Emma (UK)", bm_george: "George (UK)",
};

export class Voice {
  constructor() {
    this.worker = new Worker(workerUrl("voice.worker.js"), { type: "module" });
    this.n = 0;
    this.wait = new Map();
    this.queue = Promise.resolve();
    this.worker.onmessage = (e) => {
      const w = this.wait.get(e.data.id);
      if (!w) return;
      if (e.data.type === "progress") { w.progress && w.progress(e.data.p); return; }
      this.wait.delete(e.data.id);
      e.data.type === "error" ? w.reject(new Error(e.data.error)) : w.resolve(e.data);
    };
    // a worker that can't start (blocked, or its file missing) never answers: fail what's waiting, so the page says
    // so instead of "Getting ready…" forever
    this.worker.onerror = (e) => {
      e.preventDefault?.();
      const err = new Error(`the voice worker didn't start${e.message ? `: ${e.message}` : ""}`);
      this.wait.forEach((w) => w.reject(err)); this.wait.clear();
      this.broken = err;
    };
  }

  _call(msg, progress) {
    const id = ++this.n;
    if (this.broken) return Promise.reject(this.broken);
    return new Promise((resolve, reject) => {
      this.wait.set(id, { resolve, reject, progress });
      this.worker.postMessage({ ...msg, id });
    });
  }

  async load({ device = "wasm", dtype = "q8", voice = "af_heart", onProgress } = {}) {
    this.voice = voice;
    this.info = await this._call({ type: "load", device, dtype, voice }, onProgress);
    return this.info;
  }

  /** Speak one sentence. Calls are serialized, so sentences come back in order. */
  say(text, voice = this.voice) {
    const job = this.queue.then(() => this._call({ type: "say", text, voice }));
    this.queue = job.catch(() => {});
    return job;
  }
}
