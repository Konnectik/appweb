import React from "react";
import { useCurrentFrame, interpolate } from "remotion";

interface TapCursorProps {
  x: number;        // pixels from left edge of phone screen
  y: number;        // pixels from top edge of phone screen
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
