// Kokoro (82M, Apache-2.0) in a worker. One sentence per request; returns 24 kHz mono float samples.
import { KokoroTTS } from "kokoro-js";

let tts = null;

self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    if (type === "load") {
      const t0 = performance.now();
      tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
        dtype: e.data.dtype || "q8",
        device: e.data.device || "wasm",
        progress_callback: (p) => self.postMessage({ id, type: "progress", p }),
      });
      const w0 = performance.now();
      await tts.generate("Hello there.", { voice: e.data.voice || "af_heart" });
      self.postMessage({ id, type: "ready", load_ms: Math.round(w0 - t0), warm_ms: Math.round(performance.now() - w0) });
    } else if (type === "say") {
      const t0 = performance.now();
      const audio = await tts.generate(e.data.text, { voice: e.data.voice, speed: e.data.speed || 1 });
      const samples = audio.audio; // Float32Array
      self.postMessage({ id, type: "audio", samples, rate: audio.sampling_rate, ms: Math.round(performance.now() - t0) },
        [samples.buffer]);
    }
  } catch (err) {
    self.postMessage({ id, type: "error", error: String(err && err.message || err) });
  }
};
