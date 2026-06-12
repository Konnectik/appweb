export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const TRANSITION_FRAMES = 8;

export const SCENE_DURATIONS = {
  intro: 5 * FPS,      // 150
  login: 6 * FPS,      // 180
  map: 7 * FPS,        // 210
  kzonePopup: 5 * FPS, // 150
  bundles: 7 * FPS,    // 210
  purchase: 6 * FPS,   // 180
  usage: 8 * FPS,      // 240
  outro: 6 * FPS,      // 180
} as const;

export const TOTAL_FRAMES = Object.values(SCENE_DURATIONS).reduce(
  (a, b) => a + b,
  0
); // 1500

// TransitionSeries overlaps adjacent scenes during each transition.
// 8 scenes → 7 transitions → 1500 - (7 × 8) = 1444 actual frames
export const COMPOSITION_FRAMES = TOTAL_FRAMES - 7 * TRANSITION_FRAMES; // 1444

export const BRAND_RED = "#E42320";

// Phone frame layout on the 1080×1920 canvas
export const PHONE = {
  outerWidth: 640,
  outerHeight: 1280,
  outerX: 220,        // (1080 - 640) / 2
  outerY: 320,        // (1920 - 1280) / 2
  borderRadius: 50,
  screenWidth: 600,
  screenHeight: 1140,
  screenOffsetX: 20,  // from outer left edge
  screenOffsetY: 70,  // from outer top edge (space for notch)
} as const;
