import React from "react";
import { AbsoluteFill, Img } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import usageScreenshot from "../assets/screenshots/07-usage.png";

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
