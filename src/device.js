// Which devices may make videos. Making a lesson loads a 1-2.4 GB model onto the graphics chip; phone and tablet
// browsers crash under that, so they never start it: they get the shelves only.
// Kept dependency-free: index.html runs the same test inline before the service worker registers.

/** True for phones and tablets (including iPads that report themselves as a Mac, and Android tablets). */
export function isHandheld(nav = navigator, mm = (q) => window.matchMedia(q).matches) {
  const ua = nav.userAgent || "";
  if (nav.userAgentData && nav.userAgentData.mobile) return true;
  if (/iPhone|iPad|iPod|Android|Mobile|Silk|Kindle|PlayBook|BB10|Windows Phone|Opera Mini|IEMobile/i.test(ua)) return true;
  if (/Macintosh/.test(ua) && nav.maxTouchPoints > 1) return true;                     // iPadOS desktop mode
  if (mm("(pointer: coarse)") && !mm("(any-pointer: fine)")) return true;             // touch-only screen
  return false;
}

/** { ok, why }: may this device make videos? `why` is a sentence for the student when it can't. */
export function canCreate() {
  if (isHandheld()) return { ok: false, why: "Videos are made on laptops and desktop computers. On this device you can watch them and ask for new ones." };
  if (!("gpu" in navigator)) return { ok: false, why: "This browser can't make videos (it has no WebGPU). Use Google Chrome or Microsoft Edge on a laptop or desktop computer." };
  if (!("VideoEncoder" in window)) return { ok: false, why: "This browser can't make video files. Use Google Chrome or Microsoft Edge on a laptop or desktop computer." };
  return { ok: true, why: "" };
}
