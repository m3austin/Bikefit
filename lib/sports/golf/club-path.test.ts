import { describe, expect, it } from "vitest";

import type { Point2 } from "@/lib/kernel/geometry";
import type { PathFrame, PathPoint } from "@/lib/kernel/object-path";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";
import {
  CLUB_PATH,
  closestReturn,
  clubStarts,
  clubWindow,
  compareWayDown,
  fineTimes,
  finishFrame,
  followTimes,
  foundTaps,
  frameAt,
  guesses,
  leastSure,
  marksMissing,
  offFeet,
  pickTry,
  pictureRegion,
  pivotOf,
  probeTimes,
  regionPose,
  sampleTimes,
  shownPath,
  strikeFrame,
  torsoLength,
  traceClub,
  tryStart,
  type ClubTry,
} from "@/lib/sports/golf/club-path";

function pose(joints: Record<number, [number, number]>): PoseFrame {
  return Array.from({ length: 33 }, (_, i) => {
    const at = joints[i];
    return at
      ? { x: at[0], y: at[1], z: 0, visibility: 1 }
      : { x: 0, y: 0, z: 0, visibility: 0 };
  });
}

const standing = pose({
  [LANDMARK.LEFT_SHOULDER]: [0.45, 0.4],
  [LANDMARK.RIGHT_SHOULDER]: [0.55, 0.4],
  [LANDMARK.LEFT_HIP]: [0.45, 0.6],
  [LANDMARK.RIGHT_HIP]: [0.55, 0.6],
  [LANDMARK.LEFT_WRIST]: [0.48, 0.55],
  [LANDMARK.RIGHT_WRIST]: [0.52, 0.57],
});

const point = (
  tMs: number,
  kind: PathPoint["kind"],
  x = 0,
  margin = 0,
): PathPoint => ({ index: tMs / 10, tMs, x, y: 0, kind, margin });

describe("window and sampling", () => {
  it("pads the swing and stays inside the clip", () => {
    expect(clubWindow({ takeaway: 50, impact: 950 }, 1000, 1)).toEqual({
      fromMs: 0,
      toMs: 1000,
    });
    expect(clubWindow({ takeaway: 500, impact: 900 }, 2000, 1)).toEqual({
      fromMs: 400,
      toMs: 1000,
    });
  });

  it("samples at 60 Hz with one extra on each side", () => {
    const times = sampleTimes({ fromMs: 400, toMs: 1000 }, 5000, 1);
    expect(times).toHaveLength(39);
    expect(times[0]).toBeCloseTo(400 - 1000 / 60);
    expect(times[1]).toBe(400);
    expect(times[38]).toBeCloseTo(1000 + 1000 / 60);
  });

  it("samples a long window more coarsely", () => {
    const times = sampleTimes({ fromMs: 0, toMs: 4000 }, 4000, 1);
    expect(times).toHaveLength(CLUB_PATH.maxSamples + 2);
    expect(Math.min(...times)).toBe(0);
    expect(Math.max(...times)).toBe(4000);
  });

  it("stretches the window, the step and the edge for slow motion", () => {
    const window = clubWindow({ takeaway: 4000, impact: 9000 }, 60_000, 4);
    expect(window).toEqual({ fromMs: 3600, toMs: 9400 });
    const times = sampleTimes(window, 60_000, 4);
    expect(times).toHaveLength(90);
    expect(times[2]! - times[1]!).toBeCloseTo(4000 / 60);
    const frames = [{ fromMs: 4000 }, { fromMs: 9000 }];
    const impact = 9000 + 4 * CLUB_PATH.edgeMs;
    expect(marksMissing(frames, { takeaway: 4000, impact }, 4)).toBe(false);
    expect(marksMissing(frames, { takeaway: 4000, impact }, 1)).toBe(true);
  });

  it("looks for fine frames in the 33 real ms before impact", () => {
    const times = probeTimes(1000, 4);
    expect(times).toHaveLength(9);
    expect(times[8]).toBe(1000);
    expect(times[0]).toBeCloseTo(1000 - (4 * 1000) / 30);
    expect(Math.min(...probeTimes(10, 1))).toBe(0);
  });

  describe.each([1, 4, 8])("with fine frames, at slow %i", (slow) => {
    const gaps = (backMs: number) => {
      const marks = { top: (200 + backMs) * slow, impact: (450 + backMs) * slow };
      const window = clubWindow(
        { takeaway: 200 * slow, impact: marks.impact },
        1e6,
        slow,
      );
      const times = fineTimes(window, marks, 1e6, slow);
      expect(times.length + 2).toBeLessThanOrEqual(CLUB_PATH.maxFrames);
      expect(times[0]!).toBeLessThan(window.fromMs);
      expect(times[times.length - 1]!).toBeGreaterThan(window.toMs);
      // Impact is on the grid, so its frame keeps an even time.
      expect(Math.min(...times.map((t) => Math.abs(t - marks.impact)))).toBe(0);
      const real = times.slice(1).map((t, i) => (t - times[i]!) / slow);
      return [real[0]!, real[real.length - 1]!].map((g) => Math.round(1000 / g));
    };

    it("reads the way down as finely as the picture limit allows", () => {
      expect(gaps(300)).toEqual([60, 240]);
      expect(gaps(800)).toEqual([60, 120]);
      expect(gaps(1500)).toEqual([30, 120]);
    });
  });

  it("falls back to the coarse grid for a very long window", () => {
    const window = { fromMs: 0, toMs: 9000 };
    expect(fineTimes(window, { top: 8000, impact: 8900 }, 1e5, 1)).toEqual(
      sampleTimes(window, 1e5, 1),
    );
  });

  it("samples the follow-through after the window, and only inside the clip", () => {
    const window = clubWindow({ takeaway: 1000, impact: 2000 }, 9000, 1);
    const times = followTimes(window, 2000, 9000, 1);
    expect(times).toHaveLength(18);
    expect(times[0]).toBeCloseTo(2133.3, 0);
    expect(times.at(-1)).toBeLessThanOrEqual(2700);
    expect(Math.max(...followTimes(window, 2000, 2300, 1))).toBeLessThanOrEqual(2300);
    expect(followTimes(clubWindow({ takeaway: 1000, impact: 2000 }, 2050, 1), 2000, 2050, 1)).toEqual([]);
    const slow = clubWindow({ takeaway: 4000, impact: 8000 }, 36000, 4);
    expect(followTimes(slow, 8000, 36000, 4)).toEqual(times.map((t) => expect.closeTo(t * 4)));
  });

  it("offers the frame where the club passes its starting spot", () => {
    const start = { x: 100, y: 100 };
    const frame = (tMs: number, spots: [x: number, motion: number][]) => ({
      tMs,
      pivot: null,
      candidates: spots.map(([x, motion]) => ({ x, y: 100, motion, color: [0, 0, 0] as const, beyond: 0 })),
    });
    const frames = [
      frame(1000, [[100, 90]]),
      frame(2000, [[300, 80]]),
      frame(2033, [[300, 80], [110, 6]]),
      frame(2066, [[120, 50], [90, 40]]),
      frame(2100, [[250, 80]]),
    ];
    expect(strikeFrame(frames, start, 2000, 100, 1)).toBe(3);
    expect(strikeFrame(frames, start, 2000, 10, 1)).toBeNull();
    expect(strikeFrame(frames, start, 500, 100, 1)).toBeNull();
    expect(strikeFrame(frames, start, 1500, 100, 4)).toBe(0);
  });

  it("offers a finish only when the clip holds a follow-through", () => {
    const until = (end: number) =>
      Array.from({ length: end / 100 + 1 }, (_, i) => ({ fromMs: i * 100 }));
    expect(finishFrame(until(3000), 2000, 1)).toBe(24);
    expect(finishFrame(until(2300), 2000, 1)).toBe(23);
    expect(finishFrame(until(2200), 2000, 1)).toBeNull();
  });

  it("finds the frame on screen for a 30 fps clip sampled at 60 Hz", () => {
    // Repeated pictures were dropped, so each frame keeps its first sample time.
    const step = 1000 / 60;
    const frames = [0, 2 * step, 4 * step].map((fromMs) => ({ fromMs }));
    expect(frameAt(frames, step)).toBe(0);
    expect(frameAt(frames, 3 * step)).toBe(1);
    expect(frameAt(frames, 4 * step)).toBe(2);
    expect(frameAt(frames, 2 * step - 0.5)).toBe(1);
    expect(frameAt(frames, -5)).toBe(0);
    expect(frameAt(frames, 5000)).toBe(2);
  });

  it("notices a mark that has left the captured frames", () => {
    const frames = [{ fromMs: 400 }, { fromMs: 1000 }];
    const edge = CLUB_PATH.edgeMs;
    const missing = (takeaway: number, impact: number) =>
      marksMissing(frames, { takeaway, impact }, 1);
    expect(missing(500, 900)).toBe(false);
    expect(missing(400 - edge, 1000 + edge)).toBe(false);
    expect(missing(400 - edge - 1, 900)).toBe(true);
    expect(missing(500, 1000 + edge + 1)).toBe(true);
    expect(missing(0, 900)).toBe(true);
    expect(missing(500, 3000)).toBe(true);
    expect(marksMissing([], { takeaway: 500, impact: 900 }, 1)).toBe(true);
  });
});

describe("picture region", () => {
  it("measures the torso in picture heights", () => {
    expect(torsoLength(standing, 0.5)).toBeCloseTo(0.2);
    expect(torsoLength(pose({}), 0.5)).toBeNull();
  });

  it("grows the body box by the club's reach, aspect corrected", () => {
    const r = pictureRegion([standing], 2, 0.1)!;
    expect(r.x).toBeCloseTo(0.45 - 0.13);
    expect(r.x + r.w).toBeCloseTo(0.55 + 0.13);
    expect(r.y).toBeCloseTo(0.4 - 0.22);
    expect(r.y + r.h).toBeCloseTo(0.6 + 0.03);
  });

  it("clamps to the picture", () => {
    expect(pictureRegion([standing], 0.5, 0.4)).toEqual({
      x: 0,
      y: 0,
      w: 1,
      h: expect.closeTo(0.72) as number,
    });
    expect(pictureRegion([pose({})], 1, 0.2)).toBeNull();
  });

  it("maps a pose to region pixels and puts the pivot between the wrists", () => {
    const mapped = regionPose(
      standing,
      { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      200,
      100,
    );
    expect(mapped[LANDMARK.NOSE]).toBeNull();
    expect(mapped[LANDMARK.LEFT_HIP]!.x).toBeCloseTo(80);
    expect(mapped[LANDMARK.LEFT_HIP]!.y).toBeCloseTo(70);
    const pivot = pivotOf(mapped)!;
    expect(pivot.x).toBeCloseTo(100);
    expect(pivot.y).toBeCloseTo(62);
    expect(pivotOf([])).toBeNull();
  });
});

describe("reading the path", () => {
  const path = [
    point(0, "sure"),
    point(10, "tapped"),
    point(20, "sure"),
    point(30, "estimate", 0, 1),
    point(40, "tapped"),
    point(50, "estimate", 0, 0.2),
    point(60, "tapped"),
    point(70, "sure"),
  ];

  it("draws only between the first and last tap, split by phase and certainty", () => {
    const shown = shownPath(path, 40, 100);
    expect(shown.points.map((p) => p.tMs)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(
      shown.runs.map((r) => [r.phase, r.solid, r.points.map((p) => p.tMs)]),
    ).toEqual([
      ["back", true, [10, 20]],
      ["back", false, [20, 30, 40]],
      ["down", false, [40, 50, 60]],
    ]);
    expect(shownPath([point(0, "sure")], 40, 100).runs).toEqual([]);
  });

  it("splits off the follow-through after impact", () => {
    const { runs } = shownPath(path, 20, 40);
    expect(runs.map((r) => [r.phase, r.points.map((p) => p.tMs)])).toEqual([
      ["back", [10, 20]],
      ["down", [20, 30, 40]],
      ["through", [40, 50, 60]],
    ]);
  });

  it("lists the guesses from takeaway on", () => {
    const from = (takeaway: number) => guesses(path, takeaway).map((p) => p.tMs);
    expect(from(10)).toEqual([30, 50]);
    expect(from(40)).toEqual([50]);
  });

  it("picks the weakest guess other than the frame on screen", () => {
    const guessed = guesses(path, 10);
    expect(leastSure(guessed, 1)?.tMs).toBe(50);
    expect(leastSure(guessed, 5)?.tMs).toBe(30);
    expect(leastSure(guessed.slice(1), 5)).toBeNull();
    expect(leastSure([], 0)).toBeNull();
  });

  it("finds where the club head comes back to its start", () => {
    const swing = [
      point(10, "tapped", 0),
      point(20, "sure", 1),
      point(30, "tapped", 200),
      point(40, "sure", 20),
      point(50, "estimate", 0),
      point(60, "sure", 80),
    ];
    expect(closestReturn(swing, 10, 30, 90, 100)?.tMs).toBe(40);
    expect(closestReturn(swing, 10, 30, 35, 100)).toBeNull();
    expect(closestReturn(swing, 10, 30, 90, 50)).toBeNull();
    expect(closestReturn([], 10, 30, 90, 100)).toBeNull();
  });

  it("finds a return that comes after the last tap", () => {
    const early = [
      point(10, "tapped", 0),
      point(30, "tapped", 200),
      point(40, "tapped", 90),
      point(50, "sure", 2),
    ];
    expect(closestReturn(early, 10, 30, 90, 100)?.tMs).toBe(50);
  });
});

describe("finding the club head without a tap", () => {
  const BODY = 100;
  const HANDS = { x: 300, y: 300 };
  const TAKEAWAY = 5;
  const IMPACT = 35;
  type Spot = readonly [x: number, y: number, motion: number];

  /** Up and round to the top at frame 25, back down faster, and on through. */
  const clubAt = (i: number): Point2 => {
    const turn =
      i <= TAKEAWAY
        ? 0
        : i <= 25
          ? (Math.PI * (1 - Math.cos((Math.PI * (i - TAKEAWAY)) / 20))) / 2
          : Math.PI * (1 - ((i - 25) / (IMPACT - 25)) ** 2);
    return {
      x: HANDS.x - 200 * Math.sin(turn),
      y: HANDS.y + 200 * Math.cos(turn),
    };
  };

  const swing = (others: (i: number) => Spot[], slow = 1, count = 45) =>
    Array.from({ length: count }, (_, i): PathFrame & { fromMs: number } => {
      const { x, y } = clubAt(i);
      const spots: Spot[] = [[x, y, i < TAKEAWAY ? 5 : 40], ...others(i)];
      const tMs = (i * 1000 * slow) / 60;
      return {
        tMs,
        fromMs: tMs,
        pivot: HANDS,
        candidates: spots.map(([sx, sy, motion], n) => ({
          x: sx,
          y: sy,
          motion,
          color: n === 0 ? [20, 20, 20] : [200, 200, 200],
          beyond: 0,
        })),
      };
    });
  /** A shoe that lifts and settles, which also "comes back" at impact. */
  const shoe = (i: number): Spot[] => [[380, 480 - (i % 3), 30]];

  const search = (frames: ReturnType<typeof swing>, slow = 1) => {
    const at = (i: number) => frames[i]!.tMs;
    const tries = clubStarts(frames, at(TAKEAWAY), BODY, slow)
      .map((s) => tryStart(frames, s, at(IMPACT), BODY, slow))
      .filter((t): t is ClubTry => t !== null);
    const best = pickTry(tries, BODY);
    return best && foundTaps(frames, best, at(TAKEAWAY), BODY, slow);
  };

  it.each([1, 8])("follows the club, not the shoe, at slow %i", (slow) => {
    const frames = swing(shoe, slow);
    const taps = search(frames, slow)!;
    expect(taps[0]!.index).toBeLessThanOrEqual(TAKEAWAY);
    const path = traceClub(frames, taps, BODY, slow);
    for (let i = taps[0]!.index; i <= taps[1]!.index; i++) {
      const club = clubAt(i);
      expect(Math.hypot(path[i]!.x - club.x, path[i]!.y - club.y)).toBeLessThan(20);
    }
    expect(Math.abs(taps[1]!.index - IMPACT)).toBeLessThanOrEqual(1);
  });

  it("asks instead when only the shoe comes back", () => {
    const frames = swing(shoe).map((f) => ({
      ...f,
      candidates: f.candidates.slice(1),
    }));
    expect(search(frames)).toBeNull();
  });

  it("turns down a path that jumps from one thing to another", () => {
    const at = (i: number): Spot =>
      i > 10 && i < 30 ? [330, 60, 40] : [330, 480, 40];
    const frames = swing((i) => [at(i)]).map((f) => ({
      ...f,
      candidates: f.candidates.slice(1),
    }));
    const starts = clubStarts(frames, frames[TAKEAWAY]!.tMs, BODY, 1);
    expect(starts.length).toBeGreaterThan(0);
    for (const s of starts) {
      expect(tryStart(frames, s, frames[IMPACT]!.tMs, BODY, 1)).toBeNull();
    }
  });

  it("leaves out what moves on a foot", () => {
    const at = (x: number) => ({
      x,
      y: 480,
      motion: 10,
      color: [0, 0, 0] as const,
      beyond: 0,
    });
    const body: (Point2 | null)[] = Array.from({ length: 33 }, () => null);
    expect(offFeet([at(380)], body, BODY)).toHaveLength(1);
    body[LANDMARK.LEFT_FOOT_INDEX] = { x: 370, y: 475 };
    expect(offFeet([at(380), at(420)], body, BODY)).toEqual([at(420)]);
  });

  it("asks when something else fits nearly as well", () => {
    const line = (x: number) =>
      Array.from({ length: 3 }, (_, i) => ({ ...point(i * 10, "sure", x) }));
    const attempt = (x: number, misfit: number): ClubTry => ({
      taps: [0, 2].map((index) => ({ index, x, y: 0, color: [0, 0, 0] })) as unknown as ClubTry["taps"],
      path: line(x),
      misfit,
    });
    const best = attempt(0, 1);
    expect(pickTry([], BODY)).toBeNull();
    expect(pickTry([attempt(200, 1.1), best], BODY)).toBeNull();
    expect(pickTry([attempt(200, 2), best], BODY)).toBe(best);
    // The same thing found twice is no rival.
    expect(pickTry([attempt(10, 1.1), best], BODY)).toBe(best);
  });

  it("goes on to the finish only while the club is surely followed", () => {
    const frames = Array.from({ length: 80 }, (_, i) => ({
      tMs: i * 10,
      fromMs: i * 10,
    }));
    const attempt = (kind: PathPoint["kind"], step: number): ClubTry => ({
      taps: [
        { index: 2, x: 0, y: 0, color: [0, 0, 0] },
        { index: 20, x: 0, y: 0, color: [0, 0, 0] },
      ],
      path: frames.map((f, i) => point(f.tMs, kind, Math.max(0, i - 20) * step)),
      misfit: 1,
    });
    const last = (t: ClubTry) => foundTaps(frames, t, 20, BODY, 1).map((p) => p.index);
    expect(last(attempt("sure", 10))).toEqual([2, 20, 60]);
    expect(last(attempt("estimate", 10))).toEqual([2, 20]);
    expect(last(attempt("sure", 300))).toEqual([2, 20]);
  });
});

describe("tracing in slow motion", () => {
  it("gives the same path as at normal speed, in video time", () => {
    // Uneven spacing, a head on a curve, and a rival that jumps about.
    const real = [0, 17, 33, 50, 54, 58, 63, 67, 71];
    const frames = (slow: number) =>
      real.map((t, i) => ({
        tMs: t * slow,
        pivot: { x: 100, y: 100 },
        candidates: [
          { x: 40 + t, y: 200 - t * t * 0.01, motion: 8, color: [0, 0, 0] as const, beyond: 0 },
          { x: 100 + 40 * (i % 2), y: 60, motion: 9, color: [40, 40, 40] as const, beyond: 0 },
        ],
      }));
    const taps = [0, 3, 8].map((index) => {
      const { x, y, color } = frames(1)[index]!.candidates[0]!;
      return { index, x, y, color };
    });
    const normal = traceClub(frames(1), taps, 50, 1);
    const slowed = traceClub(frames(4), taps, 50, 4);
    expect(slowed.map((p) => p.tMs)).toEqual(real.map((t) => t * 4));
    slowed.forEach((p, i) => {
      expect(p).toMatchObject({ x: normal[i]!.x, y: normal[i]!.y, kind: normal[i]!.kind });
      expect(p.margin).toBeCloseTo(normal[i]!.margin);
    });
  });
});

describe("way down against way up", () => {
  const SCALE = 100;
  /** Up along x = 100, over the top at y = 0, down `gap` torso lengths nearer
   * the ball, per height from the top down. The hips are 100 px behind. */
  const swing = (
    gaps: readonly [number, number, number],
    { mirror = 1, guesses = [] as number[] } = {},
  ) => {
    // Heights straddle 55, 40 and 25 percent of a 200 px rise.
    const spots: [number, number][] = [
      [100, 200], [100, 160], [100, 135], [100, 105], [100, 60], [60, 0],
      [100 + SCALE * gaps[0], 60], [100 + SCALE * gaps[0], 105],
      [100 + SCALE * gaps[1], 105], [100 + SCALE * gaps[1], 135],
      [100 + SCALE * gaps[2], 135], [100 + SCALE * gaps[2], 160],
      [100, 200],
    ];
    const points: PathPoint[] = spots.map(([x, y], index) => ({
      index,
      tMs: index * 10,
      x: mirror * x,
      y,
      kind: guesses.includes(index) ? "estimate" : index % 5 ? "sure" : "tapped",
      margin: index / 10,
    }));
    const hips: (Point2 | null)[] = [];
    hips[LANDMARK.LEFT_HIP] = { x: mirror * -10, y: 100 };
    hips[LANDMARK.RIGHT_HIP] = { x: mirror * 10, y: 100 };
    return compareWayDown(
      points,
      points.map(() => ({ pose: hips })),
      { takeaway: 0, impact: 12 },
      SCALE,
    );
  };

  it.each([
    ["right-handed", 1],
    ["left-handed", -1],
  ])("reads toward the ball as positive: %s", (_, mirror) => {
    expect(swing([0.3, 0.4, 0.5], { mirror })).toEqual({
      ok: true,
      side: "outside",
      gap: expect.closeTo(0.4) as number,
    });
    expect(swing([-0.3, -0.2, -0.5], { mirror })).toEqual({
      ok: true,
      side: "inside",
      gap: expect.closeTo(-0.3) as number,
    });
  });

  it("calls a small gap the same, and a changing side mixed", () => {
    expect(swing([0.05, -0.05, 0.08])).toMatchObject({ side: "same" });
    expect(swing([0.3, 0.05, -0.3])).toMatchObject({ side: "mixed" });
    // A dip inside the dead zone is not a second side.
    expect(swing([0.3, 0.3, -0.05])).toMatchObject({ side: "outside" });
  });

  it("uses only solid crossings, and needs two of them", () => {
    // Points 1 and 2 are either side of the lowest height.
    expect(swing([0.3, 0.4, 9], { guesses: [1] })).toEqual({
      ok: true,
      side: "outside",
      gap: expect.closeTo(0.35) as number,
    });
    const blocked = swing([0.3, 0.4, 0.5], { guesses: [1, 9, 4, 7] });
    expect(blocked).toMatchObject({ ok: false, why: "points" });
    // The lowest and middle heights need one tap each; the first is offered.
    expect(!blocked.ok && blocked.guess?.index).toBe(1);
  });

  it("ignores a guess away from the heights it reads", () => {
    expect(swing([0.3, 0.4, 0.5], { guesses: [5] })).toMatchObject({ ok: true });
  });

  it("says when the ball side is not known", () => {
    const at = { takeaway: 0, impact: 1 };
    const path = [point(0, "tapped", 100), point(10, "tapped", 100)];
    expect(compareWayDown(path, [], at, SCALE)).toMatchObject({ why: "hips" });
    const under: (Point2 | null)[] = [];
    under[LANDMARK.LEFT_HIP] = { x: 90, y: 0 };
    under[LANDMARK.RIGHT_HIP] = { x: 110, y: 0 };
    expect(
      compareWayDown(path, [{ pose: under }, { pose: under }], at, SCALE),
    ).toMatchObject({ why: "hips" });
    expect(compareWayDown([], [], at, SCALE)).toMatchObject({ why: "points" });
  });
});
