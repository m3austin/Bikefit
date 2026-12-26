import { describe, expect, it } from "vitest";

import { phaseAt, swingTime, timeline } from "@/lib/sports/golf/compare";

const MARKS = { takeaway: 1000, top: 1900, impact: 2200 };

describe("swingTime", () => {
  it("lands on the marks, straight between them", () => {
    const at = (p: number) => swingTime(MARKS, p, 1, 10_000);
    expect([at(0), at(0.5), at(1), at(1.5), at(2)]).toEqual([
      1000, 1450, 1900, 2050, 2200,
    ]);
  });

  it("runs in real time outside the swing, within limits", () => {
    const at = (p: number) => swingTime(MARKS, p, 1, 10_000);
    expect([at(-0.2), at(-3), at(2.5), at(9)]).toEqual([800, 500, 2700, 3000]);
  });

  it("stretches the ends for a slow clip", () => {
    const slow = { takeaway: 4000, top: 7600, impact: 8800 };
    expect(swingTime(slow, -0.5, 4, 20_000)).toBe(2000);
    expect(swingTime(slow, 2.8, 4, 20_000)).toBe(12_000);
  });

  it("stays inside the clip", () => {
    expect(swingTime({ ...MARKS, takeaway: 100 }, -0.5, 1, 10_000)).toBe(0);
    expect(swingTime(MARKS, 2.8, 1, 2500)).toBe(2500);
  });

  it("never goes backwards along the timeline", () => {
    const line = timeline(MARKS, 1, 10_000);
    expect(line).toEqual({
      start: -0.5,
      top: 0.9,
      impact: 1.2,
      end: 2,
    });
    let before = -1;
    for (let pos = line.start; pos <= line.end; pos += 0.01) {
      const t = swingTime(MARKS, phaseAt(line, pos), 1, 10_000);
      expect(t).toBeGreaterThanOrEqual(before);
      before = t;
    }
    expect(phaseAt(line, line.top)).toBe(1);
    expect(phaseAt(line, line.impact)).toBe(2);
  });

  it("trims the timeline to the first clip", () => {
    const line = timeline({ takeaway: 200, top: 1100, impact: 1400 }, 1, 1500);
    expect(line.start).toBe(-0.2);
    expect(line.end).toBeCloseTo(1.3);
  });
});
