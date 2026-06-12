import { describe, it, expect } from "vitest";
import {
  FPS,
  WIDTH,
  HEIGHT,
  SCENE_DURATIONS,
  TOTAL_FRAMES,
  COMPOSITION_FRAMES,
  TRANSITION_FRAMES,
} from "../src/constants";

describe("constants", () => {
  it("TOTAL_FRAMES equals the sum of all SCENE_DURATIONS", () => {
    const sum = Object.values(SCENE_DURATIONS).reduce((a, b) => a + b, 0);
    expect(sum).toBe(TOTAL_FRAMES);
  });

  it("all scene durations are positive integers", () => {
    for (const d of Object.values(SCENE_DURATIONS)) {
      expect(d).toBeGreaterThan(0);
      expect(Number.isInteger(d)).toBe(true);
    }
  });

  it("TOTAL_FRAMES is 1500 (sum of scene durations)", () => {
    expect(TOTAL_FRAMES).toBe(1500);
  });

  it("COMPOSITION_FRAMES accounts for TransitionSeries overlap (1500 - 7×8 = 1444)", () => {
    expect(COMPOSITION_FRAMES).toBe(1444);
  });

  it("FPS is 30", () => {
    expect(FPS).toBe(30);
  });

  it("canvas is 1080x1920", () => {
    expect(WIDTH).toBe(1080);
    expect(HEIGHT).toBe(1920);
  });

  it("TRANSITION_FRAMES is 8", () => {
    expect(TRANSITION_FRAMES).toBe(8);
  });
});
