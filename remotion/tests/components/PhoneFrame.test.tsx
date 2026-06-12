import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PhoneFrame } from "../../src/components/PhoneFrame";

describe("PhoneFrame", () => {
  it("renders children inside the screen slot", () => {
    const { getByText } = render(
      <PhoneFrame>
        <div>screen content</div>
      </PhoneFrame>
    );
    expect(getByText("screen content")).toBeInTheDocument();
  });

  it("renders without crashing when no children", () => {
    const { container } = render(<PhoneFrame />);
    expect(container.firstChild).not.toBeNull();
  });

  it("applies translateY when provided", () => {
    const { container } = render(<PhoneFrame translateY={200} />);
    const outer = container.firstChild as HTMLElement;
    expect(outer.style.transform).toContain("translateY(200px)");
  });

  it("applies scale when provided", () => {
    const { container } = render(<PhoneFrame scale={0.5} />);
    const outer = container.firstChild as HTMLElement;
    expect(outer.style.transform).toContain("scale(0.5)");
  });
});
