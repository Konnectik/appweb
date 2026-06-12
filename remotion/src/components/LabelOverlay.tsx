import React from "react";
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
