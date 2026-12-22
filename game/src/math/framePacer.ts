/**
 * Tolerance (ms) for vsync jitter so a 60 Hz display whose rAF fires slightly early
 * (e.g. 16.5 ms) never drops down to 30 FPS.
 */
const FRAME_JITTER_TOLERANCE_MS = 1.5;

export interface FramePacer {
  /**
   * Returns `true` when enough time has elapsed to render the next frame while keeping
   * the long-term frame rate at or below `maxFps`.
   */
  shouldRender(nowMs: number): boolean;
}

export function createFramePacer(maxFps: number): FramePacer {
  const intervalMs = 1000 / maxFps;
  let nextRenderMs: number | null = null;

  return {
    shouldRender(nowMs: number): boolean {
      if (nextRenderMs === null) {
        nextRenderMs = nowMs + intervalMs;
        return true;
      }
      if (nowMs + FRAME_JITTER_TOLERANCE_MS < nextRenderMs) {
        return false;
      }
      // Advance by one interval to keep steady cadence on non-multiple refresh rates (e.g. 144 Hz),
      // and snap forward if we fell more than a frame behind (e.g. backgrounded tab).
      const advanced = nextRenderMs + intervalMs;
      nextRenderMs = advanced < nowMs ? nowMs + intervalMs : advanced;
      return true;
    },
  };
}
