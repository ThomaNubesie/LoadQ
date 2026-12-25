// 2026-12-25: a notification tapped while the app was closed used to open its screen and then be covered at once by
// the start-up redirect (app/index.tsx router.replace to the home screen). The start-up redirect now marks itself
// done here; notification routing waits for it (at most 5 s), so the notification's screen opens ON TOP of home.
let routed = false;
const waiting: (() => void)[] = [];
export function markRouted() {
  if (routed) return;
  routed = true;
  // let the home screen mount before anything is pushed over it
  setTimeout(() => { while (waiting.length) { try { waiting.shift()!(); } catch { /* ignore */ } } }, 450);
}
export function whenRouted(cb: () => void) {
  if (routed) { cb(); return; }
  waiting.push(cb);
  setTimeout(() => { if (!routed) markRouted(); }, 5000);   // never wait forever
}
