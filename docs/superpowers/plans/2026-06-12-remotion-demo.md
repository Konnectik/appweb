# Remotion Onboarding Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone `remotion/` project that renders a ~60-second portrait video (1080×1920, 30 fps) showing the full Konnectik user journey inside an animated phone frame mockup.

**Architecture:** Eight scene components render app screenshots inside a `PhoneFrame` component. All scenes are stitched in a single `<TransitionSeries>` inside `KonnectikDemo.tsx`. A Playwright script auto-captures screenshots from `localhost:3000` into `src/assets/screenshots/`. The `remotion/` folder is standalone (its own `package.json`) and lives at the repo root alongside the Next.js app.

**Tech Stack:** Remotion 4.x, `@remotion/transitions` (TransitionSeries + fade), React 18, TypeScript, Vitest + @testing-library/react + jsdom (unit tests), Playwright + tsx (screenshot capture), dotenv

---

## File Map

| File | Responsibility |
|------|---------------|
| `remotion/package.json` | Deps: remotion, @remotion/*, react@18, vitest, playwright, tsx |
| `remotion/tsconfig.json` | TypeScript config (jsx: react-jsx, bundler resolution) |
| `remotion/remotion.config.ts` | Remotion build config (codec, pixel format) |
| `remotion/vitest.config.ts` | Vitest config (jsdom, setup file) |
| `remotion/src/types.d.ts` | `declare module '*.png'` for image imports |
| `remotion/src/constants.ts` | FPS, dimensions, SCENE_DURATIONS, TOTAL_FRAMES, TRANSITION_FRAMES, COMPOSITION_FRAMES |
| `remotion/src/index.ts` | `registerRoot(RemotionRoot)` entry point |
| `remotion/src/Root.tsx` | `<Composition>` registration with correct frame count |
| `remotion/src/KonnectikDemo.tsx` | Main composition: PhoneFrame + TransitionSeries of all 8 scenes |
| `remotion/src/components/PhoneFrame.tsx` | White phone bezel (640×1280 on 1080×1920 canvas); screen slot for children |
| `remotion/src/components/TapCursor.tsx` | Animated press/release circle; props: x, y, startFrame |
| `remotion/src/components/LabelOverlay.tsx` | Fade-in/out pill label; props: text, startFrame, sceneDuration |
| `remotion/src/scenes/IntroScene.tsx` | Red bg + logo-white + tagline slide-up (5s) |
| `remotion/src/scenes/LoginScene.tsx` | Login screenshot + 3 tap cursors (6s) |
| `remotion/src/scenes/MapScene.tsx` | Map screenshot + ping pulse animation (7s) |
| `remotion/src/scenes/KZonePopupScene.tsx` | K-Zone popup screenshot + tap "Accéder →" (5s) |
| `remotion/src/scenes/BundlesScene.tsx` | Bundles screenshot + tap card (7s) |
| `remotion/src/scenes/PurchaseScene.tsx` | Confirm sheet screenshot + tap + checkmark (6s) |
| `remotion/src/scenes/UsageScene.tsx` | Usage screenshot + tap disconnect (8s) |
| `remotion/src/scenes/OutroScene.tsx` | Red bg + logo-white + CTA text + fade to black (6s) |
| `remotion/src/assets/screenshots/` | 7 PNGs captured by capture script |
| `remotion/src/assets/logo-white.png` | Copied from `../public/logo-white.png` by capture script |
| `remotion/src/assets/logo-red.png` | Copied from `../public/logo-red.png` by capture script |
| `remotion/scripts/capture-screenshots.ts` | Playwright: logs in, navigates each screen, saves PNGs |
| `remotion/tests/setup.ts` | Vitest global setup: jest-dom + remotion module mock |
| `remotion/tests/constants.test.ts` | Verifies TOTAL_FRAMES sum, all durations are positive integers |
| `remotion/tests/components/PhoneFrame.test.tsx` | Renders children; applies translateY style |
| `remotion/tests/components/TapCursor.test.tsx` | Null before startFrame; renders during animation; null after |
| `remotion/tests/components/LabelOverlay.test.tsx` | Renders text; opacity 0 before startFrame |

---

## Task 1: Project Scaffolding

**Files:**
- Create: `remotion/package.json`
- Create: `remotion/tsconfig.json`
- Create: `remotion/remotion.config.ts`
- Create: `remotion/vitest.config.ts`
- Create: `remotion/src/types.d.ts`
- Create: `remotion/.env.example`
- Create: `remotion/.gitignore`
- Create: `remotion/tests/setup.ts`

- [ ] **Step 1: Create `remotion/package.json`**

```json
{
  "name": "konnectik-remotion",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "studio": "remotion studio src/index.ts",
    "render": "remotion render src/index.ts KonnectikDemo out/konnectik-demo.mp4 --codec h264 --pixel-format yuv420p",
    "capture": "tsx scripts/capture-screenshots.ts",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "react": "^18.3.0",
    "react-dom": "^18.3.0",
    "remotion": "^4.0.0",
    "@remotion/cli": "^4.0.0",
    "@remotion/transitions": "^4.0.0"
  },
  "devDependencies": {
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0",
    "typescript": "^5.6.0",
    "@vitejs/plugin-react": "^4.3.0",
    "vitest": "^2.1.0",
    "@testing-library/react": "^16.0.0",
    "@testing-library/jest-dom": "^6.6.0",
    "jsdom": "^25.0.0",
    "playwright": "^1.48.0",
    "tsx": "^4.19.0",
    "dotenv": "^16.4.0"
  }
}
```

- [ ] **Step 2: Create `remotion/tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "lib": ["ES2020", "DOM"],
    "jsx": "react-jsx",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src", "scripts", "tests"]
}
```

- [ ] **Step 3: Create `remotion/remotion.config.ts`**

```typescript
import { Config } from "@remotion/cli/config";

Config.setVideoImageFormat("jpeg");
Config.setCodec("h264");
Config.setPixelFormat("yuv420p");
```

- [ ] **Step 4: Create `remotion/vitest.config.ts`**

```typescript
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    globals: true,
  },
});
```

- [ ] **Step 5: Create `remotion/src/types.d.ts`**

```typescript
declare module "*.png" {
  const content: string;
  export default content;
}
```

- [ ] **Step 6: Create `remotion/.env.example`**

```
DEMO_EMAIL=your-test-account@example.com
DEMO_PASSWORD=your-test-password
```

- [ ] **Step 7: Create `remotion/.gitignore`**

```
node_modules/
out/
.env
src/assets/screenshots/
src/assets/logo-red.png
src/assets/logo-white.png
```

- [ ] **Step 8: Create `remotion/tests/setup.ts`**

```typescript
import "@testing-library/jest-dom";
import { vi } from "vitest";

vi.mock("remotion", async () => {
  const React = await import("react");
  return {
    useCurrentFrame: vi.fn(() => 0),
    useVideoConfig: vi.fn(() => ({
      fps: 30,
      width: 1080,
      height: 1920,
      durationInFrames: 1500,
      id: "KonnectikDemo",
    })),
    interpolate: vi.fn(
      (frame: number, inputRange: number[], outputRange: number[]) => {
        if (frame <= inputRange[0]) return outputRange[0];
        if (frame >= inputRange[inputRange.length - 1])
          return outputRange[outputRange.length - 1];
        const i = inputRange.findIndex(
          (v, idx) =>
            idx < inputRange.length - 1 &&
            frame >= inputRange[idx] &&
            frame <= inputRange[idx + 1]
        );
        if (i === -1) return outputRange[0];
        const t =
          (frame - inputRange[i]) / (inputRange[i + 1] - inputRange[i]);
        return outputRange[i] + t * (outputRange[i + 1] - outputRange[i]);
      }
    ),
    spring: vi.fn(() => 1),
    Img: ({
      src,
      style,
    }: {
      src: string;
      style?: React.CSSProperties;
    }) => React.createElement("img", { src, style, alt: "" }),
    AbsoluteFill: ({
      children,
      style,
    }: {
      children?: React.ReactNode;
      style?: React.CSSProperties;
    }) =>
      React.createElement(
        "div",
        { style: { position: "absolute", inset: 0, ...style } },
        children
      ),
    Sequence: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    staticFile: vi.fn((path: string) => `/public/${path}`),
  };
});
```

- [ ] **Step 9: Install dependencies**

```powershell
cd remotion
npm install
```

Expected: `node_modules/` created, no errors.

- [ ] **Step 10: Commit**

```powershell
cd ..
git add remotion/package.json remotion/tsconfig.json remotion/remotion.config.ts remotion/vitest.config.ts remotion/src/types.d.ts remotion/.env.example remotion/.gitignore remotion/tests/setup.ts
git commit -m "feat(remotion): scaffold project with deps, tsconfig, vitest, test setup"
```

---

## Task 2: Animation Constants

**Files:**
- Create: `remotion/src/constants.ts`
- Create: `remotion/tests/constants.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `remotion/tests/constants.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import {
  FPS,
  WIDTH,
  HEIGHT,
  SCENE_DURATIONS,
  TOTAL_FRAMES,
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
```

- [ ] **Step 2: Run tests to confirm they fail**

```powershell
cd remotion
npm test
```

Expected: FAIL — `Cannot find module '../src/constants'`

- [ ] **Step 3: Create `remotion/src/constants.ts`**

```typescript
export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const TRANSITION_FRAMES = 8;

export const SCENE_DURATIONS = {
  intro: 5 * FPS,       // 150 frames
  login: 6 * FPS,       // 180 frames
  map: 7 * FPS,         // 210 frames
  kzonePopup: 5 * FPS,  // 150 frames
  bundles: 7 * FPS,     // 210 frames
  purchase: 6 * FPS,    // 180 frames
  usage: 8 * FPS,       // 240 frames
  outro: 6 * FPS,       // 180 frames
} as const;

export const TOTAL_FRAMES = Object.values(SCENE_DURATIONS).reduce(
  (a, b) => a + b,
  0
); // 1500 (scene durations sum — used for test assertions)

// TransitionSeries overlaps adjacent scenes during each transition,
// so the actual composition is shorter by (n_transitions × TRANSITION_FRAMES).
// 8 scenes → 7 transitions → 1500 - (7 × 8) = 1444 frames
export const COMPOSITION_FRAMES = TOTAL_FRAMES - 7 * TRANSITION_FRAMES; // 1444

export const BRAND_RED = "#E42320";

// Phone frame layout on the 1080×1920 canvas
export const PHONE = {
  outerWidth: 640,
  outerHeight: 1280,
  outerX: 220,  // (1080 - 640) / 2
  outerY: 320,  // (1920 - 1280) / 2
  borderRadius: 50,
  screenWidth: 600,
  screenHeight: 1140,
  screenOffsetX: 20,  // from outer left edge
  screenOffsetY: 70,  // from outer top edge (space for notch)
} as const;
```

- [ ] **Step 4: Run tests to confirm they pass**

```powershell
npm test
```

Expected: All 6 tests PASS.

- [ ] **Step 5: Commit**

```powershell
cd ..
git add remotion/src/constants.ts remotion/tests/constants.test.ts
git commit -m "feat(remotion): animation constants and scene durations"
```

---

## Task 3: PhoneFrame Component

**Files:**
- Create: `remotion/src/components/PhoneFrame.tsx`
- Create: `remotion/tests/components/PhoneFrame.test.tsx`

- [ ] **Step 1: Write the failing tests**

Create `remotion/tests/components/PhoneFrame.test.tsx`:

```typescript
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PhoneFrame } from "../../src/components/PhoneFrame";

describe("PhoneFrame", () => {
  it("renders children inside the screen slot", () => {
    const { getByText } = render(
      <PhoneFrame>
        <div>screen content</div>
      </PhoneFrame>
    );
    expect(getByText("screen content")).toBeInTheDocument();
  });

  it("renders without crashing when no children", () => {
    const { container } = render(<PhoneFrame />);
    expect(container.firstChild).not.toBeNull();
  });

  it("applies translateY when provided", () => {
    const { container } = render(<PhoneFrame translateY={200} />);
    const outer = container.firstChild as HTMLElement;
    expect(outer.style.transform).toContain("translateY(200px)");
  });

  it("applies scale when provided", () => {
    const { container } = render(<PhoneFrame scale={0.5} />);
    const outer = container.firstChild as HTMLElement;
    expect(outer.style.transform).toContain("scale(0.5)");
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```powershell
cd remotion && npm test
```

Expected: FAIL — `Cannot find module '../../src/components/PhoneFrame'`

- [ ] **Step 3: Create `remotion/src/components/PhoneFrame.tsx`**

```tsx
import React from "react";
import { PHONE } from "../constants";

interface PhoneFrameProps {
  scale?: number;
  translateY?: number;
  children?: React.ReactNode;
}

export const PhoneFrame: React.FC<PhoneFrameProps> = ({
  scale = 1,
  translateY = 0,
  children,
}) => {
  return (
    <div
      style={{
        position: "absolute",
        left: PHONE.outerX,
        top: PHONE.outerY,
        width: PHONE.outerWidth,
        height: PHONE.outerHeight,
        transform: `scale(${scale}) translateY(${translateY}px)`,
        transformOrigin: "center center",
      }}
    >
      {/* White phone body */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "white",
          borderRadius: PHONE.borderRadius,
          boxShadow: "0 24px 80px rgba(0,0,0,0.35)",
        }}
      />
      {/* Notch */}
      <div
        style={{
          position: "absolute",
          top: 14,
          left: "50%",
          transform: "translateX(-50%)",
          width: 120,
          height: 32,
          background: "#111",
          borderRadius: 16,
        }}
      />
      {/* Screen slot */}
      <div
        style={{
          position: "absolute",
          left: PHONE.screenOffsetX,
          top: PHONE.screenOffsetY,
          width: PHONE.screenWidth,
          height: PHONE.screenHeight,
          overflow: "hidden",
          borderRadius: 12,
          background: "#000",
        }}
      >
        {children}
      </div>
      {/* Home bar */}
      <div
        style={{
          position: "absolute",
          bottom: 14,
          left: "50%",
          transform: "translateX(-50%)",
          width: 130,
          height: 5,
          background: "#333",
          borderRadius: 3,
        }}
      />
    </div>
  );
};
```

- [ ] **Step 4: Run tests to confirm they pass**

```powershell
npm test
```

Expected: All 4 PhoneFrame tests PASS (plus the 6 constants tests).

- [ ] **Step 5: Commit**

```powershell
cd ..
git add remotion/src/components/PhoneFrame.tsx remotion/tests/components/PhoneFrame.test.tsx
git commit -m "feat(remotion): PhoneFrame component"
```

---

## Task 4: TapCursor Component

**Files:**
- Create: `remotion/src/components/TapCursor.tsx`
- Create: `remotion/tests/components/TapCursor.test.tsx`

- [ ] **Step 1: Write the failing tests**

Create `remotion/tests/components/TapCursor.test.tsx`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { useCurrentFrame } from "remotion";
import { TapCursor } from "../../src/components/TapCursor";

const mockFrame = vi.mocked(useCurrentFrame);

describe("TapCursor", () => {
  it("returns null when frame is before startFrame", () => {
    mockFrame.mockReturnValue(5);
    const { container } = render(
      <TapCursor x={100} y={200} startFrame={10} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders a div during the tap animation window", () => {
    mockFrame.mockReturnValue(15);
    const { container } = render(
      <TapCursor x={100} y={200} startFrame={10} />
    );
    expect(container.firstChild).not.toBeNull();
  });

  it("returns null after the animation window ends (startFrame + 40)", () => {
    mockFrame.mockReturnValue(51); // 10 + 40 = 50, so 51 is past the window
    const { container } = render(
      <TapCursor x={100} y={200} startFrame={10} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("positions the cursor based on x and y props", () => {
    mockFrame.mockReturnValue(15);
    const { container } = render(
      <TapCursor x={150} y={300} startFrame={10} />
    );
    const el = container.firstChild as HTMLElement;
    // x - 30 = 120, y - 30 = 270 (centered on tap point)
    expect(el.style.left).toBe("120px");
    expect(el.style.top).toBe("270px");
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```powershell
cd remotion && npm test
```

Expected: FAIL — `Cannot find module '../../src/components/TapCursor'`

- [ ] **Step 3: Create `remotion/src/components/TapCursor.tsx`**

```tsx
import { useCurrentFrame, interpolate } from "remotion";

interface TapCursorProps {
  x: number;  // pixels from left edge of phone screen (PHONE.screenWidth space)
  y: number;  // pixels from top edge of phone screen (PHONE.screenHeight space)
  startFrame: number;
}

const ANIM_WINDOW = 40;

export const TapCursor: React.FC<TapCursorProps> = ({ x, y, startFrame }) => {
  const frame = useCurrentFrame();
  const localFrame = frame - startFrame;

  if (localFrame < 0 || localFrame >= ANIM_WINDOW) return null;

  const scale = interpolate(
    localFrame,
    [0, 6, 12, 22],
    [0.2, 0.7, 1.1, 1],
    { extrapolateRight: "clamp" }
  );

  const opacity = interpolate(
    localFrame,
    [0, 3, 28, ANIM_WINDOW],
    [0, 1, 1, 0],
    { extrapolateRight: "clamp" }
  );

  return (
    <div
      style={{
        position: "absolute",
        left: x - 30,
        top: y - 30,
        width: 60,
        height: 60,
        borderRadius: "50%",
        border: "3px solid rgba(255,255,255,0.9)",
        background: "rgba(255,255,255,0.2)",
        transform: `scale(${scale})`,
        opacity,
        pointerEvents: "none",
      }}
    />
  );
};
```

Note: add `import React from "react";` at the top if your build doesn't auto-inject the JSX transform.

- [ ] **Step 4: Run tests to confirm they pass**

```powershell
npm test
```

Expected: All 4 TapCursor tests PASS.

- [ ] **Step 5: Commit**

```powershell
cd ..
git add remotion/src/components/TapCursor.tsx remotion/tests/components/TapCursor.test.tsx
git commit -m "feat(remotion): TapCursor component with press/release animation"
```

---

## Task 5: LabelOverlay Component

**Files:**
- Create: `remotion/src/components/LabelOverlay.tsx`
- Create: `remotion/tests/components/LabelOverlay.test.tsx`

- [ ] **Step 1: Write the failing tests**

Create `remotion/tests/components/LabelOverlay.test.tsx`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { useCurrentFrame } from "remotion";
import { LabelOverlay } from "../../src/components/LabelOverlay";

const mockFrame = vi.mocked(useCurrentFrame);

describe("LabelOverlay", () => {
  it("renders the label text", () => {
    mockFrame.mockReturnValue(20);
    const { getByText } = render(
      <LabelOverlay text="Connexion sécurisée" startFrame={10} sceneDuration={180} />
    );
    expect(getByText("Connexion sécurisée")).toBeInTheDocument();
  });

  it("is fully transparent before startFrame", () => {
    mockFrame.mockReturnValue(5);
    const { container } = render(
      <LabelOverlay text="Test" startFrame={10} sceneDuration={180} />
    );
    const el = container.firstChild as HTMLElement;
    expect(parseFloat(el.style.opacity)).toBe(0);
  });

  it("is visible at startFrame + 20", () => {
    mockFrame.mockReturnValue(30); // startFrame=10, so localFrame=20 → fully faded in
    const { container } = render(
      <LabelOverlay text="Test" startFrame={10} sceneDuration={180} />
    );
    const el = container.firstChild as HTMLElement;
    expect(parseFloat(el.style.opacity)).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

```powershell
cd remotion && npm test
```

Expected: FAIL — `Cannot find module '../../src/components/LabelOverlay'`

- [ ] **Step 3: Create `remotion/src/components/LabelOverlay.tsx`**

```tsx
import { useCurrentFrame, interpolate } from "remotion";

interface LabelOverlayProps {
  text: string;
  startFrame?: number;
  sceneDuration: number;
}

export const LabelOverlay: React.FC<LabelOverlayProps> = ({
  text,
  startFrame = 10,
  sceneDuration,
}) => {
  const frame = useCurrentFrame();

  const opacity = interpolate(
    frame,
    [startFrame, startFrame + 15, sceneDuration - 15, sceneDuration],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  return (
    <div
      style={{
        position: "absolute",
        bottom: 40,
        left: "50%",
        transform: "translateX(-50%)",
        background: "rgba(0,0,0,0.72)",
        color: "white",
        padding: "10px 24px",
        borderRadius: 999,
        fontSize: 26,
        fontFamily: "Inter, system-ui, sans-serif",
        fontWeight: 600,
        opacity,
        whiteSpace: "nowrap",
        letterSpacing: 0.2,
      }}
    >
      {text}
    </div>
  );
};
```

- [ ] **Step 4: Run tests to confirm they pass**

```powershell
npm test
```

Expected: All 3 LabelOverlay tests PASS.

- [ ] **Step 5: Commit**

```powershell
cd ..
git add remotion/src/components/LabelOverlay.tsx remotion/tests/components/LabelOverlay.test.tsx
git commit -m "feat(remotion): LabelOverlay component with fade-in/out"
```

---

## Task 6: IntroScene

**Files:**
- Create: `remotion/src/scenes/IntroScene.tsx`
- Create: `remotion/src/assets/` directory (empty, populated by capture script in Task 15)

- [ ] **Step 1: Create `remotion/src/scenes/IntroScene.tsx`**

IntroScene is pure code — no screenshot. It renders the logo and tagline on the brand red background with entrance animations.

```tsx
import { AbsoluteFill, Img, useCurrentFrame, useVideoConfig, interpolate, spring } from "remotion";
import { BRAND_RED, SCENE_DURATIONS } from "../constants";
import logoWhite from "../assets/logo-white.png";

export const IntroScene: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const logoOpacity = interpolate(frame, [0, 20], [0, 1], {
    extrapolateRight: "clamp",
  });

  const taglineY = spring({
    frame: Math.max(0, frame - 15),
    fps,
    config: { damping: 80, stiffness: 200 },
  });
  const taglineTranslateY = interpolate(taglineY, [0, 1], [40, 0]);
  const taglineOpacity = interpolate(frame, [15, 32], [0, 1], {
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill
      style={{
        background: BRAND_RED,
        alignItems: "center",
        justifyContent: "center",
        display: "flex",
        flexDirection: "column",
        gap: 28,
      }}
    >
      <Img
        src={logoWhite}
        style={{
          width: 220,
          opacity: logoOpacity,
        }}
      />
      <div
        style={{
          color: "white",
          fontSize: 34,
          fontFamily: "Inter, system-ui, sans-serif",
          fontWeight: 500,
          opacity: taglineOpacity,
          transform: `translateY(${taglineTranslateY}px)`,
          letterSpacing: 0.5,
        }}
      >
        Connectez-vous partout
      </div>
    </AbsoluteFill>
  );
};
```

Note: `logoWhite` import will resolve once the capture script runs in Task 15. If you want to preview before that, copy `../public/logo-white.png` to `src/assets/logo-white.png` manually.

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/IntroScene.tsx
git commit -m "feat(remotion): IntroScene — logo + tagline entrance"
```

---

## Task 7: LoginScene

**Files:**
- Create: `remotion/src/scenes/LoginScene.tsx`

- [ ] **Step 1: Create `remotion/src/scenes/LoginScene.tsx`**

```tsx
import { AbsoluteFill, Img } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import loginScreenshot from "../assets/screenshots/02-login.png";

// Tap positions are in phone screen coordinates (0-600 x, 0-1140 y).
// Adjust after viewing the actual screenshot if fields are in different positions.
const TAPS = [
  { x: 300, y: 390, startFrame: 20 },  // email field
  { x: 300, y: 510, startFrame: 60 },  // password field
  { x: 300, y: 660, startFrame: 100 }, // "Se connecter" button
];

export const LoginScene: React.FC = () => {
  return (
    <AbsoluteFill>
      <Img
        src={loginScreenshot}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      {TAPS.map((tap) => (
        <TapCursor key={tap.startFrame} {...tap} />
      ))}
      <LabelOverlay
        text="Connexion sécurisée"
        startFrame={10}
        sceneDuration={SCENE_DURATIONS.login}
      />
    </AbsoluteFill>
  );
};
```

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/LoginScene.tsx
git commit -m "feat(remotion): LoginScene"
```

---

## Task 8: MapScene

**Files:**
- Create: `remotion/src/scenes/MapScene.tsx`

- [ ] **Step 1: Create `remotion/src/scenes/MapScene.tsx`**

MapScene adds a repeating ping pulse over the nearest K-Zone tower marker.

```tsx
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import mapScreenshot from "../assets/screenshots/03-map.png";

// Position of the K-Zone tower marker in phone screen coordinates.
// Adjust after viewing the actual screenshot.
const KZONE_X = 300;
const KZONE_Y = 420;
const PING_CYCLE = 45; // frames per pulse

export const MapScene: React.FC = () => {
  const frame = useCurrentFrame();
  const cycleFrame = frame % PING_CYCLE;

  const pingScale = interpolate(cycleFrame, [0, PING_CYCLE], [0.5, 2.8], {
    extrapolateRight: "clamp",
  });
  const pingOpacity = interpolate(
    cycleFrame,
    [0, PING_CYCLE * 0.4, PING_CYCLE],
    [0.8, 0.3, 0],
    { extrapolateRight: "clamp" }
  );

  return (
    <AbsoluteFill>
      <Img
        src={mapScreenshot}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      {/* Ping pulse centered on the K-Zone marker */}
      <div
        style={{
          position: "absolute",
          left: KZONE_X - 25,
          top: KZONE_Y - 25,
          width: 50,
          height: 50,
          borderRadius: "50%",
          border: "3px solid #E42320",
          transform: `scale(${pingScale})`,
          opacity: pingOpacity,
          pointerEvents: "none",
        }}
      />
      <LabelOverlay
        text="Trouvez une K-Zone près de vous"
        startFrame={10}
        sceneDuration={SCENE_DURATIONS.map}
      />
    </AbsoluteFill>
  );
};
```

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/MapScene.tsx
git commit -m "feat(remotion): MapScene with K-Zone ping pulse"
```

---

## Task 9: KZonePopupScene

**Files:**
- Create: `remotion/src/scenes/KZonePopupScene.tsx`

- [ ] **Step 1: Create `remotion/src/scenes/KZonePopupScene.tsx`**

```tsx
import { AbsoluteFill, Img } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import kzonePopupScreenshot from "../assets/screenshots/04-kzone-popup.png";

// The popup appears showing zone name, status, and "Accéder →" button.
// Adjust tap positions after viewing the screenshot.
const TAPS = [
  { x: 300, y: 380, startFrame: 15 }, // tap on tower marker
  { x: 300, y: 700, startFrame: 80 }, // tap "Accéder →" button
];

export const KZonePopupScene: React.FC = () => {
  return (
    <AbsoluteFill>
      <Img
        src={kzonePopupScreenshot}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      {TAPS.map((tap) => (
        <TapCursor key={tap.startFrame} {...tap} />
      ))}
      <LabelOverlay
        text="Accédez à la K-Zone"
        startFrame={10}
        sceneDuration={SCENE_DURATIONS.kzonePopup}
      />
    </AbsoluteFill>
  );
};
```

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/KZonePopupScene.tsx
git commit -m "feat(remotion): KZonePopupScene"
```

---

## Task 10: BundlesScene

**Files:**
- Create: `remotion/src/scenes/BundlesScene.tsx`

- [ ] **Step 1: Create `remotion/src/scenes/BundlesScene.tsx`**

```tsx
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import bundlesScreenshot from "../assets/screenshots/05-bundles.png";

// Simulated scroll: the screenshot translates upward to suggest scrolling.
// Tap on a bundle card near the end of the scene.
const TAP = { x: 300, y: 500, startFrame: 140 };

export const BundlesScene: React.FC = () => {
  const frame = useCurrentFrame();

  // Scroll animation: slides screenshot up by 120px between frames 30-90
  const scrollY = interpolate(frame, [30, 90], [0, -120], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <Img
        src={bundlesScreenshot}
        style={{
          width: "100%",
          height: "110%", // slightly taller to allow scroll room
          objectFit: "cover",
          objectPosition: "top",
          transform: `translateY(${scrollY}px)`,
        }}
      />
      <TapCursor {...TAP} />
      <LabelOverlay
        text="Choisissez votre forfait"
        startFrame={10}
        sceneDuration={SCENE_DURATIONS.bundles}
      />
    </AbsoluteFill>
  );
};
```

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/BundlesScene.tsx
git commit -m "feat(remotion): BundlesScene with scroll animation"
```

---

## Task 11: PurchaseScene

**Files:**
- Create: `remotion/src/scenes/PurchaseScene.tsx`

- [ ] **Step 1: Create `remotion/src/scenes/PurchaseScene.tsx`**

```tsx
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import purchaseScreenshot from "../assets/screenshots/06-purchase-confirm.png";

// Tap "Confirmer" button, then show success checkmark
const CONFIRM_TAP = { x: 300, y: 750, startFrame: 80 };
const CHECKMARK_APPEAR_FRAME = 110;

export const PurchaseScene: React.FC = () => {
  const frame = useCurrentFrame();

  const checkmarkOpacity = interpolate(
    frame,
    [CHECKMARK_APPEAR_FRAME, CHECKMARK_APPEAR_FRAME + 15],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  // Checkmark stroke-dashoffset animates from 40→0 (draws the check)
  const strokeOffset = interpolate(
    frame,
    [CHECKMARK_APPEAR_FRAME + 5, CHECKMARK_APPEAR_FRAME + 25],
    [40, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  return (
    <AbsoluteFill>
      <Img
        src={purchaseScreenshot}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      <TapCursor {...CONFIRM_TAP} />
      {/* Success checkmark overlay */}
      <div
        style={{
          position: "absolute",
          top: "38%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: 90,
          height: 90,
          borderRadius: "50%",
          background: "#22c55e",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          opacity: checkmarkOpacity,
        }}
      >
        <svg width="48" height="48" viewBox="0 0 48 48">
          <polyline
            points="10,26 20,36 38,16"
            stroke="white"
            strokeWidth="4"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="40"
            strokeDashoffset={strokeOffset}
          />
        </svg>
      </div>
      <LabelOverlay
        text="Paiement depuis votre wallet"
        startFrame={10}
        sceneDuration={SCENE_DURATIONS.purchase}
      />
    </AbsoluteFill>
  );
};
```

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/PurchaseScene.tsx
git commit -m "feat(remotion): PurchaseScene with checkmark animation"
```

---

## Task 12: UsageScene

**Files:**
- Create: `remotion/src/scenes/UsageScene.tsx`

- [ ] **Step 1: Create `remotion/src/scenes/UsageScene.tsx`**

```tsx
import { AbsoluteFill, Img } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import usageScreenshot from "../assets/screenshots/07-usage.png";

// Tap "Déconnecter" button near the end of the scene
const DISCONNECT_TAP = { x: 300, y: 900, startFrame: 190 };

export const UsageScene: React.FC = () => {
  return (
    <AbsoluteFill>
      <Img
        src={usageScreenshot}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      <TapCursor {...DISCONNECT_TAP} />
      <LabelOverlay
        text="Votre session Wi-Fi est active"
        startFrame={10}
        sceneDuration={SCENE_DURATIONS.usage}
      />
    </AbsoluteFill>
  );
};
```

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/UsageScene.tsx
git commit -m "feat(remotion): UsageScene"
```

---

## Task 13: OutroScene

**Files:**
- Create: `remotion/src/scenes/OutroScene.tsx`

- [ ] **Step 1: Create `remotion/src/scenes/OutroScene.tsx`**

```tsx
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { BRAND_RED, SCENE_DURATIONS } from "../constants";
import logoWhite from "../assets/logo-white.png";

export const OutroScene: React.FC = () => {
  const frame = useCurrentFrame();
  const duration = SCENE_DURATIONS.outro;

  const logoOpacity = interpolate(frame, [0, 20], [0, 1], {
    extrapolateRight: "clamp",
  });

  const ctaOpacity = interpolate(frame, [25, 45], [0, 1], {
    extrapolateRight: "clamp",
  });

  // Fade to black in the last 30 frames
  const fadeToBlack = interpolate(
    frame,
    [duration - 30, duration],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  return (
    <AbsoluteFill
      style={{
        background: BRAND_RED,
        alignItems: "center",
        justifyContent: "center",
        display: "flex",
        flexDirection: "column",
        gap: 32,
      }}
    >
      <Img src={logoWhite} style={{ width: 220, opacity: logoOpacity }} />
      <div
        style={{
          color: "white",
          fontSize: 30,
          fontFamily: "Inter, system-ui, sans-serif",
          fontWeight: 500,
          opacity: ctaOpacity,
          letterSpacing: 0.5,
        }}
      >
        Téléchargez l'app Konnectik
      </div>
      {/* Fade-to-black overlay */}
      <AbsoluteFill
        style={{ background: "#000", opacity: fadeToBlack }}
      />
    </AbsoluteFill>
  );
};
```

- [ ] **Step 2: Commit**

```powershell
cd ..
git add remotion/src/scenes/OutroScene.tsx
git commit -m "feat(remotion): OutroScene with fade-to-black"
```

---

## Task 14: Composition Root

**Files:**
- Create: `remotion/src/index.ts`
- Create: `remotion/src/Root.tsx`
- Create: `remotion/src/KonnectikDemo.tsx`

- [ ] **Step 1: Create `remotion/src/index.ts`**

```typescript
import { registerRoot } from "remotion";
import { RemotionRoot } from "./Root";

registerRoot(RemotionRoot);
```

- [ ] **Step 2: Create `remotion/src/Root.tsx`**

```tsx
import { Composition } from "remotion";
import { KonnectikDemo } from "./KonnectikDemo";
import { FPS, WIDTH, HEIGHT, COMPOSITION_FRAMES } from "./constants";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="KonnectikDemo"
      component={KonnectikDemo}
      durationInFrames={COMPOSITION_FRAMES}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
  );
};
```

- [ ] **Step 3: Create `remotion/src/KonnectikDemo.tsx`**

```tsx
import { AbsoluteFill, useCurrentFrame, useVideoConfig, spring, interpolate } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { PhoneFrame } from "./components/PhoneFrame";
import { IntroScene } from "./scenes/IntroScene";
import { LoginScene } from "./scenes/LoginScene";
import { MapScene } from "./scenes/MapScene";
import { KZonePopupScene } from "./scenes/KZonePopupScene";
import { BundlesScene } from "./scenes/BundlesScene";
import { PurchaseScene } from "./scenes/PurchaseScene";
import { UsageScene } from "./scenes/UsageScene";
import { OutroScene } from "./scenes/OutroScene";
import {
  BRAND_RED,
  SCENE_DURATIONS,
  TRANSITION_FRAMES,
  COMPOSITION_FRAMES,
} from "./constants";

const FADE = linearTiming({ durationInFrames: TRANSITION_FRAMES });

export const KonnectikDemo: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Phone frame enters from below during first 30 frames
  const phoneEntrance = spring({
    frame,
    fps,
    config: { damping: 80, stiffness: 180 },
  });
  const phoneTranslateY = interpolate(phoneEntrance, [0, 1], [300, 0]);

  return (
    <AbsoluteFill style={{ background: BRAND_RED }}>
      <PhoneFrame translateY={phoneTranslateY}>
        <TransitionSeries>
          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.intro}>
            <IntroScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.login}>
            <LoginScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.map}>
            <MapScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.kzonePopup}>
            <KZonePopupScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.bundles}>
            <BundlesScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.purchase}>
            <PurchaseScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.usage}>
            <UsageScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.outro}>
            <OutroScene />
          </TransitionSeries.Sequence>
        </TransitionSeries>
      </PhoneFrame>
    </AbsoluteFill>
  );
};
```

- [ ] **Step 4: Run all tests to confirm nothing broke**

```powershell
cd remotion && npm test
```

Expected: All tests PASS (constants × 6, PhoneFrame × 4, TapCursor × 4, LabelOverlay × 3 = 17 total).

- [ ] **Step 5: Commit**

```powershell
cd ..
git add remotion/src/index.ts remotion/src/Root.tsx remotion/src/KonnectikDemo.tsx
git commit -m "feat(remotion): composition root wiring all 8 scenes with TransitionSeries"
```

---

## Task 15: Screenshot Capture Script

**Files:**
- Create: `remotion/scripts/capture-screenshots.ts`
- Create: `remotion/src/assets/` directory placeholder

**Prerequisites before running this script:**
- The Konnectik Next.js app must be running on `localhost:3000` (`npm run dev` from the repo root)
- `remotion/.env` must exist with `DEMO_EMAIL` and `DEMO_PASSWORD` (a real Supabase test account with wallet balance > 0 and no pending sessions)

- [ ] **Step 1: Create `remotion/scripts/capture-screenshots.ts`**

```typescript
import { chromium } from "playwright";
import { copyFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import * as dotenv from "dotenv";

dotenv.config({ path: join(__dirname, "../.env") });

const EMAIL = process.env.DEMO_EMAIL!;
const PASSWORD = process.env.DEMO_PASSWORD!;

if (!EMAIL || !PASSWORD) {
  console.error("Missing DEMO_EMAIL or DEMO_PASSWORD in remotion/.env");
  process.exit(1);
}

const SCREENSHOTS_DIR = join(__dirname, "../src/assets/screenshots");
const ASSETS_DIR = join(__dirname, "../src/assets");

async function main() {
  mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  // Copy logos from the Next.js public folder
  const publicDir = join(__dirname, "../../public");
  copyFileSync(join(publicDir, "logo-white.png"), join(ASSETS_DIR, "logo-white.png"));
  copyFileSync(join(publicDir, "logo-red.png"), join(ASSETS_DIR, "logo-red.png"));
  console.log("✓ Copied logos");

  const browser = await chromium.launch({ headless: false }); // headless: false to watch progress
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  // 1. Splash screen
  await page.goto("http://localhost:3000");
  await page.waitForTimeout(2500); // let splash animation complete
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "01-splash.png") });
  console.log("✓ 01-splash.png");

  // 2. Login screen — wait for it to appear after splash
  await page.waitForSelector('[placeholder="Email"]', { timeout: 8000 });
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "02-login.png") });
  console.log("✓ 02-login.png");

  // 3. Log in
  await page.fill('[placeholder="Email"]', EMAIL);
  await page.fill('[placeholder="Mot de passe"]', PASSWORD);
  await page.click('button:has-text("Se connecter")');

  // 4. Map screen — wait for map to render
  await page.waitForSelector(".leaflet-container", { timeout: 10000 });
  await page.waitForTimeout(1500); // tiles load
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "03-map.png") });
  console.log("✓ 03-map.png");

  // 5. K-Zone popup — click the first visible tower marker
  // The markers are SVG images; click the first one
  const marker = page.locator('img[src*="telecom-tower"], .leaflet-marker-icon').first();
  await marker.click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "04-kzone-popup.png") });
  console.log("✓ 04-kzone-popup.png");

  // 6. Bundles screen — click "Accéder à la K-zone"
  await page.click('button:has-text("Accéder")');
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "05-bundles.png") });
  console.log("✓ 05-bundles.png");

  // 7. Purchase confirm — click the first bundle card
  const bundleCard = page.locator('[data-testid="bundle-card"], .bundle-card, button').filter({ hasText: "XAF" }).first();
  await bundleCard.click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "06-purchase-confirm.png") });
  console.log("✓ 06-purchase-confirm.png");

  // 8. Usage screen — confirm purchase (requires wallet balance)
  await page.click('button:has-text("Confirmer")');
  await page.waitForTimeout(3000); // edge function call
  // Wait for usage screen (countdown visible)
  await page.waitForSelector('text=Déconnecter', { timeout: 10000 });
  await page.screenshot({ path: join(SCREENSHOTS_DIR, "07-usage.png") });
  console.log("✓ 07-usage.png");

  await browser.close();
  console.log("\nAll screenshots captured successfully.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

Note on bundle card selector: the exact selector depends on the component. If the auto-click fails, run the script with `headless: false` (already set), watch it, and adjust the selector on line `bundleCard` to match what you see in DevTools.

- [ ] **Step 2: Create `remotion/.env` from the example**

```powershell
cd remotion
copy .env.example .env
# Edit .env and fill in DEMO_EMAIL and DEMO_PASSWORD
```

- [ ] **Step 3: Run the capture script**

Make sure the Konnectik app is running (`npm run dev` in a separate terminal from the repo root), then:

```powershell
cd remotion
npm run capture
```

Expected output:
```
✓ Copied logos
✓ 01-splash.png
✓ 02-login.png
✓ 03-map.png
✓ 04-kzone-popup.png
✓ 05-bundles.png
✓ 06-purchase-confirm.png
✓ 07-usage.png

All screenshots captured successfully.
```

If any step fails: the browser window is visible (`headless: false`), so you can watch exactly where it stops. Adjust the failing selector and re-run.

- [ ] **Step 4: Commit**

```powershell
cd ..
git add remotion/scripts/capture-screenshots.ts
git commit -m "feat(remotion): Playwright screenshot capture script"
```

---

## Task 16: Preview in Remotion Studio

- [ ] **Step 1: Launch the Studio**

```powershell
cd remotion
npm run studio
```

Expected: Remotion Studio opens at `http://localhost:3000` (or `3001` if the Next.js app is already on 3000 — Remotion will auto-pick the next free port). Open the printed URL in your browser.

- [ ] **Step 2: Verify the composition**

In the Studio sidebar, click `KonnectikDemo`. You should see:
- Total duration: 1500 frames (50s)
- Width: 1080, Height: 1920
- Play through all 8 scenes

Scrub through the timeline and check:
- [ ] Intro: logo + tagline appear with animation on red bg
- [ ] Phone frame enters from below via spring (first ~30 frames)
- [ ] Login: screenshot visible inside phone, 3 tap cursors fire in sequence, label visible
- [ ] Map: screenshot visible, red ping pulse repeats, label visible
- [ ] K-Zone popup: screenshot visible, 2 tap cursors, label visible
- [ ] Bundles: screenshot scrolls upward, tap cursor fires, label visible
- [ ] Purchase: screenshot visible, tap cursor, green checkmark draws
- [ ] Usage: screenshot visible, tap cursor at end, label visible
- [ ] Outro: red bg + logo + CTA, fades to black

- [ ] **Step 3: Adjust tap cursor positions if needed**

If tap cursors land in the wrong spots (e.g., off the button), open the scene file and update the `x`/`y` coordinates. Use DevTools in the Studio (`Right-click → Inspect`) to measure pixel positions on the screenshot. Re-save and Remotion hot-reloads instantly.

---

## Task 17: Render Final MP4

- [ ] **Step 1: Render the video**

```powershell
cd remotion
npm run render
```

Expected: Progress bar 0–100%, then:
```
Rendered 1500 frames in ~Xs
Output: out/konnectik-demo.mp4
```

- [ ] **Step 2: Verify the output**

Open `remotion/out/konnectik-demo.mp4` in any video player. Confirm:
- Duration: ~50 seconds
- Resolution: 1080×1920 readable in player
- All scenes play without black frames or missing assets

- [ ] **Step 3: Final commit**

```powershell
cd ..
git add remotion/
git commit -m "feat(remotion): complete onboarding demo video — all 8 scenes"
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Cannot find module '../assets/logo-white.png'` | Run `npm run capture` first, or copy manually from `../public/` |
| `Cannot find module '../assets/screenshots/02-login.png'` | Run `npm run capture` |
| Studio port conflicts with Next.js on 3000 | Stop the Next.js app before opening Studio, or use `remotion studio --port 3001 src/index.ts` |
| Playwright can't find the login form | The splash screen may still be animating — increase the `waitForTimeout(2500)` delay in the capture script |
| Bundle card click fails in capture script | Update the `bundleCard` locator — open DevTools in the headless browser to find the correct selector |
| Render fails with "lambda not configured" | Use local render (`npm run render`), not Remotion Lambda |
