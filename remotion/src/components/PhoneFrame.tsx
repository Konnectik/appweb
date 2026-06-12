import React from "react";
import { PHONE } from "../constants";

interface PhoneFrameProps {
  scale?: number;
  translateY?: number;
  children?: React.ReactNode;
}

export const PhoneFrame: React.FC<PhoneFrameProps> = ({
  scale = 1,
  translateY = 0,
  children,
}) => {
  return (
    <div
      style={{
        position: "absolute",
        left: PHONE.outerX,
        top: PHONE.outerY,
        width: PHONE.outerWidth,
        height: PHONE.outerHeight,
        transform: `scale(${scale}) translateY(${translateY}px)`,
        transformOrigin: "center center",
      }}
    >
      {/* White phone body */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "white",
          borderRadius: PHONE.borderRadius,
          boxShadow: "0 24px 80px rgba(0,0,0,0.35)",
        }}
      />
      {/* Notch */}
      <div
        style={{
          position: "absolute",
          top: 14,
          left: "50%",
          transform: "translateX(-50%)",
          width: 120,
          height: 32,
          background: "#111",
          borderRadius: 16,
        }}
      />
      {/* Screen slot */}
      <div
        style={{
          position: "absolute",
          left: PHONE.screenOffsetX,
          top: PHONE.screenOffsetY,
          width: PHONE.screenWidth,
          height: PHONE.screenHeight,
          overflow: "hidden",
          borderRadius: 12,
          background: "#000",
        }}
      >
        {children}
      </div>
      {/* Home bar */}
      <div
        style={{
          position: "absolute",
          bottom: 14,
          left: "50%",
          transform: "translateX(-50%)",
          width: 130,
          height: 5,
          background: "#333",
          borderRadius: 3,
        }}
      />
    </div>
  );
};
