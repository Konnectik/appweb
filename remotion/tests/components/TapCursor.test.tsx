import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { useCurrentFrame } from "remotion";
import { TapCursor } from "../../src/components/TapCursor";

const mockFrame = vi.mocked(useCurrentFrame);

describe("TapCursor", () => {
  it("returns null when frame is before startFrame", () => {
    mockFrame.mockReturnValue(5);
    const { container } = render(
      <TapCursor x={100} y={200} startFrame={10} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders a div during the tap animation window", () => {
    mockFrame.mockReturnValue(15);
    const { container } = render(
      <TapCursor x={100} y={200} startFrame={10} />
    );
    expect(container.firstChild).not.toBeNull();
  });

  it("returns null after the animation window ends (startFrame + 40)", () => {
    mockFrame.mockReturnValue(51);
    const { container } = render(
      <TapCursor x={100} y={200} startFrame={10} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("positions the cursor based on x and y props", () => {
    mockFrame.mockReturnValue(15);
    const { container } = render(
      <TapCursor x={150} y={300} startFrame={10} />
    );
    const el = container.firstChild as HTMLElement;
    expect(el.style.left).toBe("120px");
    expect(el.style.top).toBe("270px");
  });
});
