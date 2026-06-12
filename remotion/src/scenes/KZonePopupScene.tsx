import React from "react";
import { AbsoluteFill, Img } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import kzonePopupScreenshot from "../assets/screenshots/04-kzone-popup.png";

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
