# Remotion Onboarding Demo — Design Spec

**Date:** 2026-06-12
**Purpose:** Onboarding explainer video showing the full Konnectik user journey inside a phone frame mockup. Target audience: new users learning how the app works.

---

## Overview

A ~60-second portrait video (1080×1920, 30 fps) built with Remotion. Eight scenes are stitched together in a single `<Composition>` using `<Series>` and `@remotion/transitions`. A phone frame stays fixed throughout; only the inner screenshot cross-fades between scenes. An animated tap cursor simulates user interactions on each screen. Short French label overlays name the feature being shown.

Screenshots are captured automatically from `localhost:3000` via a Playwright script and stored as static PNGs — no live browser dependency at render time.

---

## Folder Structure

```
remotion/                          # standalone — not inside the Next.js app
├── package.json                   # remotion, @remotion/*, react, playwright (dev)
├── tsconfig.json
├── remotion.config.ts             # codec: h264, fps: 30, pixelFormat: yuv420p
└── src/
    ├── Root.tsx                   # registerRoot() entry point
    ├── KonnectikDemo.tsx          # Composition: id="KonnectikDemo", 1080×1920, 1500fr
    ├── scenes/
    │   ├── IntroScene.tsx         # 5s  — logo + tagline + phone frame enter
    │   ├── LoginScene.tsx         # 6s  — login screenshot + tap cursor sequence
    │   ├── MapScene.tsx           # 7s  — map screenshot + K-Zone ping pulse
    │   ├── KZonePopupScene.tsx    # 5s  — popup screenshot + tap "Accéder →"
    │   ├── BundlesScene.tsx       # 7s  — bundles screenshot + scroll + tap card
    │   ├── PurchaseScene.tsx      # 6s  — confirm sheet screenshot + tap confirm + checkmark
    │   ├── UsageScene.tsx         # 8s  — usage screenshot + countdown animation + tap disconnect
    │   └── OutroScene.tsx         # 6s  — logo on red bg + CTA text + fade to black
    ├── components/
    │   ├── PhoneFrame.tsx         # SVG white phone bezel; accepts children for screen slot
    │   ├── TapCursor.tsx          # animated press/release circle; props: x, y, startFrame
    │   └── LabelOverlay.tsx       # floating pill label; props: text, startFrame
    └── assets/
        └── screenshots/           # PNGs captured by capture-screenshots.ts
            ├── 01-splash.png
            ├── 02-login.png
            ├── 03-map.png
            ├── 04-kzone-popup.png
            ├── 05-bundles.png
            ├── 06-purchase-confirm.png
            └── 07-usage.png       # OutroScene uses no screenshot — pure code (red bg + logo)
```

---

## Scene Breakdown

| # | Scene | Duration | Frames | Content |
|---|-------|----------|--------|---------|
| 1 | Intro | 5s | 0–150 | Logo fades in on red bg, tagline "Connectez-vous partout" slides up, phone frame enters from bottom |
| 2 | Login | 6s | 150–330 | Login screenshot in phone, tap cursor: email → password → button. Label: "Connexion sécurisée" |
| 3 | Map | 7s | 330–540 | Map with tower markers, animated ping pulse on nearest K-Zone. Label: "Trouvez une K-Zone près de vous" |
| 4 | K-Zone popup | 5s | 540–690 | Tap on tower marker, popup visible, tap "Accéder →" |
| 5 | Bundles | 7s | 690–900 | Bundles full-screen with red hero, scroll animation, tap a card. Label: "Choisissez votre forfait" |
| 6 | Purchase | 6s | 900–1080 | Confirm sheet, tap "Confirmer", success checkmark. Label: "Paiement depuis votre wallet" |
| 7 | Usage | 8s | 1080–1320 | Usage screen, SVG countdown animates, tap "Déconnecter". Label: "Votre session Wi-Fi est active" |
| 8 | Outro | 6s | 1320–1500 | Phone fades out, logo on red, CTA text, fade to black |

**Total:** 50s of scenes + ~0.27s cross-fades (8 frames × 7 transitions) ≈ 52s rendered, padded to ~60s by scene hold durations.

---

## Component Specifications

### `PhoneFrame`
- SVG white rounded rectangle (390×844 inner screen, matching iPhone 14 proportions scaled to fill 1080×1920 canvas with margin)
- Notch at top, home bar at bottom
- `children` renders into the inner screen slot via absolute positioning
- Accepts `scale` and `y` props for intro animation (enters from bottom, `spring()` easing)

### `TapCursor`
- Circle, 60px diameter, white with 40% opacity border, transparent fill
- On tap: scale from 1 → 0.7 (press, 6 frames) → 1.1 (release, 6 frames) → fade out (10 frames)
- Props: `x`, `y` (position within phone screen coordinates), `startFrame`
- Multiple taps per scene = multiple `<TapCursor>` instances with different `startFrame` offsets

### `LabelOverlay`
- White pill (rounded, semi-transparent dark bg) positioned below the phone frame or at bottom of screen
- Text fades in at `startFrame`, holds, fades out 15 frames before scene end
- Props: `text`, `startFrame`

### Transitions
- `KonnectikDemo.tsx` uses `<TransitionSeries>` from `@remotion/transitions` directly
- Each scene is wrapped in `<TransitionSeries.Sequence durationInFrames={...}>` with a `fade()` presentation, 8-frame timing
- The `PhoneFrame` wrapper sits outside `<TransitionSeries>` so the phone bezel never flickers — only the `<Img>` inside it transitions

---

## Screenshot Capture Script

`scripts/capture-screenshots.ts` — run with `npx ts-node`:

1. Launch Playwright Chromium at 390×844 (mobile viewport)
2. Navigate to `localhost:3000`, wait for splash to complete (polls for login screen visibility)
3. Screenshot splash screen → `01-splash.png`
4. Log in by filling email + password fields and clicking "Se connecter" (credentials from `DEMO_EMAIL`, `DEMO_PASSWORD` env vars)
5. Screenshot each screen in sequence; screens requiring navigation state (bundles, usage) are reached via simulated clicks matching the real user flow
6. Logo assets are referenced via relative path `../../konnectik/public/logo-red.png` — no copy step needed
7. Script exits after all 7 screenshots are saved

Credentials: `DEMO_EMAIL` and `DEMO_PASSWORD` in `remotion/.env` (gitignored).

---

## Video Output

| Setting | Value |
|---------|-------|
| Resolution | 1080×1920 (9:16 portrait) |
| Frame rate | 30 fps |
| Total frames | ~1500 |
| Codec | H.264 (yuv420p) |
| Output | `remotion/out/konnectik-demo.mp4` |
| Studio preview | `npx remotion studio` (port 3001) |

---

## Commands

```powershell
# Install dependencies
cd remotion && npm install

# Capture screenshots (app must be running on localhost:3000)
npx ts-node scripts/capture-screenshots.ts

# Preview in Remotion Studio
npx remotion studio

# Render to MP4
npx remotion render KonnectikDemo out/konnectik-demo.mp4
```

---

## Out of Scope

- Audio / background music (can be added later via `<Audio>`)
- Subtitles / captions
- Multiple language versions
- Animated map tiles (map screenshot is static)
- Real-time data (wallet balance, session timer use fixed demo values in screenshots)
