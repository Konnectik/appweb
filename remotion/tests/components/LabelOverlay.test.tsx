import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { useCurrentFrame } from "remotion";
import { LabelOverlay } from "../../src/components/LabelOverlay";

const mockFrame = vi.mocked(useCurrentFrame);

describe("LabelOverlay", () => {
  it("renders the label text", () => {
    mockFrame.mockReturnValue(20);
    const { getByText } = render(
      <LabelOverlay text="Connexion sécurisée" startFrame={10} sceneDuration={180} />
    );
    expect(getByText("Connexion sécurisée")).toBeInTheDocument();
  });

  it("is fully transparent before startFrame", () => {
    mockFrame.mockReturnValue(5);
    const { container } = render(
      <LabelOverlay text="Test" startFrame={10} sceneDuration={180} />
    );
    const el = container.firstChild as HTMLElement;
    expect(parseFloat(el.style.opacity)).toBe(0);
  });

  it("is visible at startFrame + 20", () => {
    mockFrame.mockReturnValue(30);
    const { container } = render(
      <LabelOverlay text="Test" startFrame={10} sceneDuration={180} />
    );
    const el = container.firstChild as HTMLElement;
    expect(parseFloat(el.style.opacity)).toBeGreaterThan(0);
  });
});
