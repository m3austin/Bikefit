import { describe, expect, it } from "vitest";

import type { TimedFrame } from "@/lib/kernel/tracking";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";
import {
  findSlow,
  locateSwing,
  looksLikeOtherView,
  readSwing,
  shoulderRatio,
} from "@/lib/sports/golf/clip";

const FPS = 60;
const TAKEAWAY = 6000;
const TOP = 6800;
const IMPACT = 7060;

/** Hand height (0 low, 1 top) in a 20 s clip: still, a swing at 6 s, a slow
 * lowering of the club after the finish, and a tracker jump at 15 s. */
function hands(t: number): { x: number; y: number } {
  const low = { x: 0.55, y: 0.72 };
  const up = (h: number) => ({ x: low.x - 0.15 * h, y: low.y - 0.4 * h });
  if (t < TAKEAWAY) return low;
  if (t < TOP) return up((t - TAKEAWAY) / (TOP - TAKEAWAY));
  if (t < IMPACT) return up(1 - ((t - TOP) / (IMPACT - TOP)) ** 2);
  if (t < 7500) return up(1 - (1 - (t - IMPACT) / 440) ** 2);
  if (t < 9000) return up(1);
  if (t < 12_000) return up(1 - (t - 9000) / 3000);
  if (t > 15_000 && t < 15_030) return { x: 0.1, y: 0.7 };
  return low;
}

function clip(slow = 1, shoulders = 0.02): TimedFrame[] {
  const frames: TimedFrame[] = [];
  for (let i = 0; i <= 20 * FPS; i++) {
    const t = (i * 1000) / FPS;
    const at: Partial<Record<number, { x: number; y: number }>> = {
      [LANDMARK.NOSE]: { x: 0.5, y: 0.35 },
      [LANDMARK.LEFT_SHOULDER]: { x: 0.5 - shoulders / 2, y: 0.42 },
      [LANDMARK.RIGHT_SHOULDER]: { x: 0.5 + shoulders / 2, y: 0.42 },
      [LANDMARK.LEFT_HIP]: { x: 0.49, y: 0.62 },
      [LANDMARK.RIGHT_HIP]: { x: 0.51, y: 0.62 },
      [LANDMARK.LEFT_WRIST]: hands(t),
      [LANDMARK.RIGHT_WRIST]: hands(t),
    };
    const frame: PoseFrame = Array.from({ length: 33 }, (_, k) => ({
      x: at[k]?.x ?? 0,
      y: at[k]?.y ?? 0,
      z: 0,
      visibility: at[k] ? 1 : 0,
    }));
    frames.push({ tMs: t * slow, frame });
  }
  return frames;
}

/** What the quick pass sees: one frame every 150 ms of the clip. */
const quick = (frames: TimedFrame[]) => {
  const out: TimedFrame[] = [];
  for (const f of frames) {
    const last = out[out.length - 1];
    if (!last || f.tMs - last.tMs >= 149) out.push(f);
  }
  return out;
};

describe("locateSwing", () => {
  it.each([1, 2, 4, 8])("finds the swing in a clip slowed %i times", (slow) => {
    const s = locateSwing(quick(clip(slow)), 1);
    expect(s).not.toBeNull();
    // The swing and a second of stillness are in; the jump at 15 s is not.
    expect(s!.startMs).toBeLessThan((TAKEAWAY - 700) * slow);
    expect(s!.endMs).toBeGreaterThan((IMPACT + 300) * slow);
    expect(s!.endMs).toBeLessThan(15_000 * slow);
  });

  it("gives the same reading as the whole clip", () => {
    const all = clip();
    const s = locateSwing(quick(all), 1)!;
    const part = all.filter((f) => f.tMs >= s.startMs && f.tMs <= s.endMs);
    const [a, b] = [readSwing(all, 1, "dtl"), readSwing(part, 1, "dtl")];
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(b.report.phases.takeawayTMs).toBe(a.report.phases.takeawayTMs);
      expect(b.report.phases.topTMs).toBe(a.report.phases.topTMs);
      expect(b.report.phases.impactTMs).toBe(a.report.phases.impactTMs);
      expect(b.report.spineChangeDeg).toBe(a.report.spineChangeDeg);
    }
  });

  it("says nothing when nobody swings or nobody is there", () => {
    const still = clip().filter((f) => f.tMs < 5000);
    expect(locateSwing(still, 1)).toBeNull();
    expect(locateSwing([], 1)).toBeNull();
  });
});

describe("slow motion", () => {
  it.each([1, 4, 8])("recognizes %i times slower", (slow) => {
    expect(findSlow(clip(slow), 1)).toBe(slow);
  });

  it("takes a quick swing at half speed for a normal one", () => {
    // Known limit: 260 ms slowed twice passes for a leisurely downswing. Phones
    // slow down 4 or 8 times, and the golfer can correct it.
    expect(findSlow(clip(2), 1)).toBe(1);
  });

  it("keeps moments in clip time and durations in real time", () => {
    const real = readSwing(clip(), 1, "dtl");
    const slowed = readSwing(clip(4), 1, "dtl", undefined, 4);
    expect(real.ok && slowed.ok).toBe(true);
    if (!real.ok || !slowed.ok) return;
    expect(slowed.report.phases.topTMs).toBeCloseTo(
      real.report.phases.topTMs * 4,
    );
    expect(slowed.report.timeAtTopMs).toBeCloseTo(real.report.timeAtTopMs!);
    expect(slowed.report.tempoRatio).toBeCloseTo(real.report.tempoRatio!);
  });

  it("takes the golfer's marks in clip time", () => {
    const marks = { takeaway: 24_000, top: 27_200, impact: 28_240 };
    const out = readSwing(clip(4), 1, "dtl", marks, 4);
    expect(out.ok && out.report.phases).toMatchObject({
      takeawayTMs: 24_000,
      topTMs: 27_200,
      impactTMs: 28_240,
    });
  });
});

describe("the other camera view", () => {
  const ratio = (shoulders: number) =>
    shoulderRatio(clip(1, shoulders), 1, TAKEAWAY);

  it("asks only when the shoulders clearly do not fit the view", () => {
    // Torso is 0.2 tall here: narrow, in between, wide.
    expect(looksLikeOtherView(ratio(0.02), "dtl")).toBe(false);
    expect(looksLikeOtherView(ratio(0.02), "face")).toBe(true);
    expect(looksLikeOtherView(ratio(0.08), "dtl")).toBe(false);
    expect(looksLikeOtherView(ratio(0.08), "face")).toBe(false);
    expect(looksLikeOtherView(ratio(0.16), "dtl")).toBe(true);
    expect(looksLikeOtherView(ratio(0.16), "face")).toBe(false);
    expect(looksLikeOtherView(null, "face")).toBe(false);
  });
});
