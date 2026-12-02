/**
 * The overspeed chime (like Waze's): two short soft tones made with Web Audio, no sound file.
 * Browsers only let a page make sound after a tap, so `unlockSound()` runs on the tap that starts
 * navigation.
 */
let ctx: AudioContext | null = null;

export function unlockSound() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

export function chime() {
  const c = ctx;
  if (!c) return;
  try {
    const t = c.currentTime;
    for (const [i, f] of [880, 1175].entries()) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const at = t + i * 0.18;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      o.connect(g).connect(c.destination);
      o.start(at);
      o.stop(at + 0.18);
    }
  } catch {
    /* no sound */
  }
  (window as unknown as { nmChimes?: number }).nmChimes = ((window as unknown as { nmChimes?: number }).nmChimes ?? 0) + 1;
}
