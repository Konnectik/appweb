import React from "react";
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import mapScreenshot from "../assets/screenshots/03-map.png";

// Position of the nearest K-Zone tower marker — adjust after viewing screenshot.
const KZONE_X = 300;
const KZONE_Y = 420;
const PING_CYCLE = 45;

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
