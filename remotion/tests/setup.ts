import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

vi.mock("remotion", async () => {
  const React = await import("react");
  return {
    useCurrentFrame: vi.fn(() => 0),
    useVideoConfig: vi.fn(() => ({
      fps: 30,
      width: 1080,
      height: 1920,
      durationInFrames: 1444,
      id: "KonnectikDemo",
    })),
    interpolate: vi.fn(
      (frame: number, inputRange: number[], outputRange: number[]) => {
        if (frame <= inputRange[0]) return outputRange[0];
        if (frame >= inputRange[inputRange.length - 1])
          return outputRange[outputRange.length - 1];
        const i = inputRange.findIndex(
          (_v: number, idx: number) =>
            idx < inputRange.length - 1 &&
            frame >= inputRange[idx] &&
            frame <= inputRange[idx + 1]
        );
        if (i === -1) return outputRange[0];
        const t =
          (frame - inputRange[i]) / (inputRange[i + 1] - inputRange[i]);
        return outputRange[i] + t * (outputRange[i + 1] - outputRange[i]);
      }
    ),
    spring: vi.fn(() => 1),
    Img: ({
      src,
      style,
    }: {
      src: string;
      style?: React.CSSProperties;
    }) => React.createElement("img", { src, style, alt: "" }),
    AbsoluteFill: ({
      children,
      style,
    }: {
      children?: React.ReactNode;
      style?: React.CSSProperties;
    }) =>
      React.createElement(
        "div",
        { style: { position: "absolute", inset: 0, ...style } },
        children
      ),
    Sequence: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    staticFile: vi.fn((path: string) => `/public/${path}`),
  };
});
