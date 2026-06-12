import React from "react";
import {
  AbsoluteFill,
  useCurrentFrame,
  useVideoConfig,
  spring,
  interpolate,
} from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { PhoneFrame } from "./components/PhoneFrame";
import { IntroScene } from "./scenes/IntroScene";
import { LoginScene } from "./scenes/LoginScene";
import { MapScene } from "./scenes/MapScene";
import { KZonePopupScene } from "./scenes/KZonePopupScene";
import { BundlesScene } from "./scenes/BundlesScene";
import { PurchaseScene } from "./scenes/PurchaseScene";
import { UsageScene } from "./scenes/UsageScene";
import { OutroScene } from "./scenes/OutroScene";
import { BRAND_RED, SCENE_DURATIONS, TRANSITION_FRAMES } from "./constants";

const FADE = linearTiming({ durationInFrames: TRANSITION_FRAMES });

export const KonnectikDemo: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Phone frame slides up from below during the first ~30 frames
  const phoneEntrance = spring({
    frame,
    fps,
    config: { damping: 80, stiffness: 180 },
  });
  const phoneTranslateY = interpolate(phoneEntrance, [0, 1], [300, 0]);

  return (
    <AbsoluteFill style={{ background: BRAND_RED }}>
      <PhoneFrame translateY={phoneTranslateY}>
        <TransitionSeries>
          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.intro}>
            <IntroScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.login}>
            <LoginScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.map}>
            <MapScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence
            durationInFrames={SCENE_DURATIONS.kzonePopup}
          >
            <KZonePopupScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.bundles}>
            <BundlesScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence
            durationInFrames={SCENE_DURATIONS.purchase}
          >
            <PurchaseScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.usage}>
            <UsageScene />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={FADE} />

          <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.outro}>
            <OutroScene />
          </TransitionSeries.Sequence>
        </TransitionSeries>
      </PhoneFrame>
    </AbsoluteFill>
  );
};
