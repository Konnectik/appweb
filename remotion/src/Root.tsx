import React from "react";
import { Composition } from "remotion";
import { KonnectikDemo } from "./KonnectikDemo";
import { FPS, WIDTH, HEIGHT, COMPOSITION_FRAMES } from "./constants";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="KonnectikDemo"
      component={KonnectikDemo}
      durationInFrames={COMPOSITION_FRAMES}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
  );
};
