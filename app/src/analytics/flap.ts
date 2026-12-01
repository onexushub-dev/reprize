const WINDOW_MS = 10_000;
const RETURNS = 5;

/**
 * The app going to the back and to the front over and over, which nobody does by hand: a screen or a permission request
 * in a loop. It looks like a crash to the player and leaves no crash behind (Android 1.0.3). Told once per run.
 */
export function createFlapDetector(onLoop: () => void): { active(now: number): void } {
  let times: number[] = [];
  let told = false;
  return {
    active(now) {
      if (told) return;
      times = times.filter((at) => now - at < WINDOW_MS).concat(now);
      if (times.length < RETURNS) return;
      told = true;
      onLoop();
    },
  };
}
