import { describe, expect, it } from "vitest";
import { detectUspsArticleRegions, linesInsideRegion, toPixel } from "./usps-geometry";
import type { OcrLine, OcrToken } from "@/lib/tracking/extract";

describe("USPS dynamic article region geometry", () => {
  it("detects the two Article Number headers", () => {
    const geometry = detectUspsArticleRegions(sampleLines(), 1000, 1400);
    expect(geometry).not.toBeNull();
    expect(geometry?.leftHeader.x).toBeLessThan(geometry?.rightHeader.x ?? 0);
  });

  it("derives crop boundaries from text extents and the column gutter", () => {
    const geometry = detectUspsArticleRegions(sampleLines(), 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    const leftRightEdge = geometry.leftBody.x + geometry.leftBody.width;
    const rightLeftEdge = geometry.rightBody.x;
    expect(geometry?.leftBody.x).toBeLessThan(0.2);
    expect(leftRightEdge).toBeGreaterThan(0.5);
    expect(rightLeftEdge).toBeGreaterThan(leftRightEdge);
    expect((geometry?.rightBody.x ?? 0) + (geometry?.rightBody.width ?? 0)).toBeGreaterThan(0.8);
  });

  it("extends the left body crop past a long left Article Number near the midpoint", () => {
    const geometry = detectUspsArticleRegions([
      ...sampleLines(),
      line("12 9400111899223856928412", 90, 560, 525, 582, [
        word("12", 90, 560, 120, 582),
        word("9400111899223856928412", 150, 560, 525, 582)
      ])
    ], 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    expect(toPixel(geometry.leftBody, 1000, 1400).x1).toBeGreaterThanOrEqual(543);
  });

  it("starts the right crop after the left Article Number text extent", () => {
    const lines = [
      ...sampleLines(),
      line("12 9400111899223856928412", 90, 560, 525, 582, [
        word("12", 90, 560, 120, 582),
        word("9400111899223856928412", 150, 560, 525, 582)
      ])
    ];
    const geometry = detectUspsArticleRegions(lines, 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    expect(toPixel(geometry.rightBody, 1000, 1400).x0).toBeGreaterThan(525);
    expect(toPixel(geometry.rightBody, 1000, 1400).x0).toBeLessThanOrEqual(556);
  });

  it("does not include a full left Article Number line in the right crop", () => {
    const lines = [
      ...sampleLines(),
      line("12 9400111899223856928412", 90, 560, 525, 582, [
        word("12", 90, 560, 120, 582),
        word("9400111899223856928412", 150, 560, 525, 582)
      ])
    ];
    const geometry = detectUspsArticleRegions(lines, 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    const rightBox = toPixel(geometry.rightBody, 1000, 1400);
    expect(rightBox.x0).toBeGreaterThan(525);
    expect(linesInsideRegion(lines, geometry.rightBody, 1000, 1400).map((line) => line.text)).not.toContain("12 9400111899223856928412");
  });

  it("keeps the right row-label cluster inside the right crop", () => {
    const geometry = detectUspsArticleRegions(sampleLines(), 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    expect(toPixel(geometry.rightBody, 1000, 1400).x0).toBeLessThanOrEqual(556);
  });

  it("supports the current 25-left and 21-right USPS page geometry", () => {
    const geometry = detectUspsArticleRegions(manifestLines(46), 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    const leftBox = toPixel(geometry.leftBody, 1000, 1400);
    const rightBox = toPixel(geometry.rightBody, 1000, 1400);
    expect(leftBox.x1).toBeGreaterThanOrEqual(538);
    expect(rightBox.x0).toBeGreaterThan(520);
    expect(rightBox.x0).toBeLessThanOrEqual(556);
    expect(linesInsideRegion(manifestLines(46), geometry.rightBody, 1000, 1400).map((line) => line.text)).toContain("46 9400111899223856928446");
  });

  it("uses footer indicators as the lower body boundary", () => {
    const geometry = detectUspsArticleRegions(sampleLines(), 1000, 1400);
    expect(geometry?.footerBoundaryY).toBeCloseTo(1000 / 1400, 2);
    expect((geometry?.leftBody.y ?? 0) + (geometry?.leftBody.height ?? 0)).toBeLessThan(geometry?.footerBoundaryY ?? 1);
  });

  it("keeps the crop start close to the header so row 1 is not clipped", () => {
    const geometry = detectUspsArticleRegions(sampleLines(), 1000, 1400);
    expect(geometry?.leftBody.y).toBeCloseTo(286 / 1400, 3);
  });

  it("keeps crop coordinates in the image coordinate system", () => {
    const geometry = detectUspsArticleRegions(sampleLines(), 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    expect(toPixel(geometry.leftBody, 1000, 1400).x1).toBeGreaterThan(toPixel(geometry.leftBody, 1000, 1400).x0);
    expect(toPixel(geometry.rightBody, 1000, 1400).y1).toBeLessThanOrEqual(1000);
  });

  it("tolerates slightly skewed header positions", () => {
    const geometry = detectUspsArticleRegions(sampleLines({ rightYOffset: 12 }), 1000, 1400);
    expect(geometry).not.toBeNull();
    expect(geometry?.leftBody.height).toBeGreaterThan(0.4);
  });

  it("constrains full-page recovery lines to the detected region", () => {
    const geometry = detectUspsArticleRegions(sampleLines(), 1000, 1400);
    if (!geometry) throw new Error("Expected geometry");
    const leftLines = linesInsideRegion(sampleLines(), geometry.leftBody, 1000, 1400);
    expect(leftLines.map((line) => line.text)).toContain("1 9400111899223856928401");
    expect(leftLines.map((line) => line.text)).not.toContain("26 9400111899223856928426");
    expect(leftLines.map((line) => line.text)).not.toContain("Date 08/08/2026 Time 12:00 PS Form 3883");
  });
});

function sampleLines(options: { rightYOffset?: number } = {}): OcrLine[] {
  const rightYOffset = options.rightYOffset ?? 0;
  return [
    line("Article Number", 160, 250, 330, 280, [word("Article", 160, 250, 235, 280), word("Number", 245, 250, 330, 280)]),
    line("Article Number", 650, 250 + rightYOffset, 820, 280 + rightYOffset, [
      word("Article", 650, 250 + rightYOffset, 725, 280 + rightYOffset),
      word("Number", 735, 250 + rightYOffset, 820, 280 + rightYOffset)
    ]),
    line("1 9400111899223856928401", 70, 310, 360, 330),
    line("26 9400111899223856928426", 560, 310, 860, 330),
    line("Date 08/08/2026 Time 12:00 PS Form 3883", 60, 1000, 780, 1030)
  ];
}

function manifestLines(count: number): OcrLine[] {
  const lines = [
    line("Article Number", 160, 250, 330, 280, [word("Article", 160, 250, 235, 280), word("Number", 245, 250, 330, 280)]),
    line("Article Number", 650, 250, 820, 280, [
      word("Article", 650, 250, 725, 280),
      word("Number", 735, 250, 820, 280)
    ])
  ];
  const leftRows = Math.min(count, 25);
  const rightRows = Math.max(count - 25, 0);
  for (let index = 1; index <= leftRows; index += 1) {
    const y = 310 + index * 22;
    lines.push(line(`${index} 940011189922385692${String(8400 + index).padStart(4, "0")}`, 70, y, 520, y + 18, [
      word(String(index), 70, y, 95, y + 18),
      word(`940011189922385692${String(8400 + index).padStart(4, "0")}`, 140, y, index === 24 ? 538 : 520, y + 18)
    ]));
  }
  for (let index = 1; index <= rightRows; index += 1) {
    const label = 25 + index;
    const y = 310 + index * 22;
    lines.push(line(`${label} 940011189922385692${String(8400 + label).padStart(4, "0")}`, 560, y, 950, y + 18, [
      word(String(label), 560, y, 590, y + 18),
      word(`940011189922385692${String(8400 + label).padStart(4, "0")}`, 625, y, 950, y + 18)
    ]));
  }
  lines.push(line("Date 08/08/2026 Time 12:00 PS Form 3883", 60, 1000, 780, 1030));
  return lines;
}

function line(text: string, x0: number, y0: number, x1: number, y1: number, words?: OcrToken[]): OcrLine {
  return {
    text,
    confidence: 92,
    bbox: { x0, y0, x1, y1 },
    words: words ?? text.split(/\s+/).map((part, index) => word(part, x0 + index * 60, y0, x0 + index * 60 + 50, y1))
  };
}

function word(text: string, x0: number, y0: number, x1: number, y1: number): OcrToken {
  return { text, confidence: 92, bbox: { x0, y0, x1, y1 } };
}
