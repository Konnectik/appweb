import React from "react";
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import bundlesScreenshot from "../assets/screenshots/05-bundles.png";

const TAP = { x: 300, y: 500, startFrame: 140 };

export const BundlesScene: React.FC = () => {
  const frame = useCurrentFrame();

  // Simulated scroll: screenshot slides up between frames 30–90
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
          height: "110%",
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
