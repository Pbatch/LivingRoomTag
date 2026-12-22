import { describe, expect, it } from 'vitest';
import { createFramePacer } from './framePacer';

describe('createFramePacer', () => {
  it('renders every frame on a 60 Hz display even with slight early vsync jitter', () => {
    const pacer = createFramePacer(60);
    let rendered = 0;
    let t = 0;
    for (let i = 0; i < 60; i += 1) {
      if (pacer.shouldRender(t)) rendered += 1;
      t += i % 2 === 0 ? 16.5 : 16.8;
    }
    expect(rendered).toBe(60);
  });

  it('caps a 120 Hz display to 60 FPS (every other vsync)', () => {
    const pacer = createFramePacer(60);
    let rendered = 0;
    for (let i = 0; i < 120; i += 1) {
      if (pacer.shouldRender(i * (1000 / 120))) rendered += 1;
    }
    expect(rendered).toBe(60);
  });

  it('caps a 144 Hz display to ~60 FPS', () => {
    const pacer = createFramePacer(60);
    let rendered = 0;
    for (let i = 0; i < 144; i += 1) {
      if (pacer.shouldRender(i * (1000 / 144))) rendered += 1;
    }
    expect(rendered).toBe(60);
  });

  it('does not burst frames after a long pause (e.g. backgrounded tab)', () => {
    const pacer = createFramePacer(60);
    expect(pacer.shouldRender(0)).toBe(true);
    // Resume 5 seconds later on a 120 Hz display
    expect(pacer.shouldRender(5000)).toBe(true);
    expect(pacer.shouldRender(5008.33)).toBe(false);
    expect(pacer.shouldRender(5016.67)).toBe(true);
  });
});
