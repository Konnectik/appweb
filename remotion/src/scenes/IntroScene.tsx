import React from "react";
import {
  AbsoluteFill,
  Img,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
  spring,
} from "remotion";
import { BRAND_RED } from "../constants";
import logoWhite from "../assets/logo-white.png";

export const IntroScene: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const logoOpacity = interpolate(frame, [0, 20], [0, 1], {
    extrapolateRight: "clamp",
  });

  const taglineProgress = spring({
    frame: Math.max(0, frame - 15),
    fps,
    config: { damping: 80, stiffness: 200 },
  });
  const taglineY = interpolate(taglineProgress, [0, 1], [40, 0]);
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
      <Img src={logoWhite} style={{ width: 220, opacity: logoOpacity }} />
      <div
        style={{
          color: "white",
          fontSize: 34,
          fontFamily: "Inter, system-ui, sans-serif",
          fontWeight: 500,
          opacity: taglineOpacity,
          transform: `translateY(${taglineY}px)`,
          letterSpacing: 0.5,
        }}
      >
        Connectez-vous partout
      </div>
    </AbsoluteFill>
  );
};
