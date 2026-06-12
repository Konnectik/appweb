import React from "react";
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { TapCursor } from "../components/TapCursor";
import { LabelOverlay } from "../components/LabelOverlay";
import { SCENE_DURATIONS } from "../constants";
import purchaseScreenshot from "../assets/screenshots/06-purchase-confirm.png";

const CONFIRM_TAP = { x: 300, y: 750, startFrame: 80 };
const CHECKMARK_START = 110;

export const PurchaseScene: React.FC = () => {
  const frame = useCurrentFrame();

  const checkmarkOpacity = interpolate(
    frame,
    [CHECKMARK_START, CHECKMARK_START + 15],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const strokeOffset = interpolate(
    frame,
    [CHECKMARK_START + 5, CHECKMARK_START + 25],
    [40, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  return (
    <AbsoluteFill>
      <Img
        src={purchaseScreenshot}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      <TapCursor {...CONFIRM_TAP} />
      <div
        style={{
          position: "absolute",
          top: "38%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: 90,
          height: 90,
          borderRadius: "50%",
          background: "#22c55e",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          opacity: checkmarkOpacity,
        }}
      >
        <svg width="48" height="48" viewBox="0 0 48 48">
          <polyline
            points="10,26 20,36 38,16"
            stroke="white"
            strokeWidth="4"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="40"
            strokeDashoffset={strokeOffset}
          />
        </svg>
      </div>
      <LabelOverlay
        text="Paiement depuis votre wallet"
        startFrame={10}
        sceneDuration={SCENE_DURATIONS.purchase}
      />
    </AbsoluteFill>
  );
};
