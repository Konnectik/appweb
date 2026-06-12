import React from "react";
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
        Téléchargez l&apos;app Konnectik
      </div>
      <AbsoluteFill style={{ background: "#000", opacity: fadeToBlack }} />
    </AbsoluteFill>
  );
};
