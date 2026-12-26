import { describe, expect, it } from "vitest";

import type { PathPoint } from "@/lib/kernel/object-path";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";
import {
  CLUB_PATH,
  closestReturn,
  clubWindow,
  frameAt,
  guesses,
  leastSure,
  marksMissing,
  pictureRegion,
  pivotOf,
  regionPose,
  sampleTimes,
  shownPath,
  torsoLength,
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
    expect(clubWindow({ takeaway: 50, impact: 950 }, 1000)).toEqual({
      fromMs: 0,
      toMs: 1000,
    });
    expect(clubWindow({ takeaway: 500, impact: 900 }, 2000)).toEqual({
      fromMs: 400,
      toMs: 1000,
    });
  });

  it("samples at 60 Hz with one extra on each side", () => {
    const times = sampleTimes({ fromMs: 400, toMs: 1000 }, 5000);
    expect(times).toHaveLength(39);
    expect(times[0]).toBeCloseTo(400 - 1000 / 60);
    expect(times[1]).toBe(400);
    expect(times[38]).toBeCloseTo(1000 + 1000 / 60);
  });

  it("samples a long window more coarsely", () => {
    const times = sampleTimes({ fromMs: 0, toMs: 4000 }, 4000);
    expect(times).toHaveLength(CLUB_PATH.maxSamples + 2);
    expect(Math.min(...times)).toBe(0);
    expect(Math.max(...times)).toBe(4000);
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
      marksMissing(frames, { takeaway, impact });
    expect(missing(500, 900)).toBe(false);
    expect(missing(400 - edge, 1000 + edge)).toBe(false);
    expect(missing(400 - edge - 1, 900)).toBe(true);
    expect(missing(500, 1000 + edge + 1)).toBe(true);
    expect(missing(0, 900)).toBe(true);
    expect(missing(500, 3000)).toBe(true);
    expect(marksMissing([], { takeaway: 500, impact: 900 })).toBe(true);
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
    const shown = shownPath(path, 40);
    expect(shown.points.map((p) => p.tMs)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(
      shown.runs.map((r) => [r.phase, r.solid, r.points.map((p) => p.tMs)]),
    ).toEqual([
      ["back", true, [10, 20]],
      ["back", false, [20, 30, 40]],
      ["down", false, [40, 50, 60]],
    ]);
    expect(shownPath([point(0, "sure")], 40).runs).toEqual([]);
  });

  it("lists the guesses between the marks", () => {
    const at = (impact: number) =>
      guesses(path, { takeaway: 10, impact }).map((p) => p.tMs);
    expect(at(60)).toEqual([30, 50]);
    expect(at(40)).toEqual([30]);
    expect(at(20)).toEqual([]);
  });

  it("picks the weakest guess other than the frame on screen", () => {
    const guessed = guesses(path, { takeaway: 10, impact: 60 });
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
    expect(closestReturn(swing, 10, 30, 100)?.tMs).toBe(40);
    expect(closestReturn(swing, 10, 30, 50)).toBeNull();
    expect(closestReturn([], 10, 30, 100)).toBeNull();
  });

  it("finds a return that comes after the last tap", () => {
    const early = [
      point(10, "tapped", 0),
      point(30, "tapped", 200),
      point(40, "tapped", 90),
      point(50, "sure", 2),
    ];
    expect(closestReturn(early, 10, 30, 100)?.tMs).toBe(50);
  });
});
