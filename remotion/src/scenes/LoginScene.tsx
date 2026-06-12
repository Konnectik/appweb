import React from "react";
import { AbsoluteFill, Img } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import loginScreenshot from "../assets/screenshots/02-login.png";

// Tap positions in phone screen coordinates (0–600 x, 0–1140 y).
// Adjust after viewing the actual screenshot.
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
