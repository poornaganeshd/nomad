import { describe, it, expect } from "vitest";
import { progressPercent } from "../receiptOcr";

describe("progressPercent", () => {
  it("ignores messages without a progress figure", () => {
    expect(progressPercent(null, 0, 1)).toBeNull();
    expect(progressPercent({ status: "loading tesseract core" }, 0, 1)).toBeNull();
  });
  it("counts loading as no progress yet and recognizing as the photo's share", () => {
    expect(progressPercent({ status: "loading language traineddata", progress: 1 }, 0, 1)).toBe(0);
    expect(progressPercent({ status: "recognizing text", progress: 0.5 }, 0, 1)).toBe(50);
  });
  it("spreads several photos across one 0–100 bar", () => {
    expect(progressPercent({ status: "recognizing text", progress: 0 }, 1, 2)).toBe(50);
    expect(progressPercent({ status: "recognizing text", progress: 1 }, 1, 2)).toBe(100);
  });
});
