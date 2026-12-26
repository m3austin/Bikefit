import { describe, expect, it } from "vitest";

import {
  cropToPoses,
  landmarkPoint,
  nearestFrameIndex,
  poseAt,
} from "@/lib/kernel/keyframes";
import type { TimedFrame } from "@/lib/kernel/tracking";
import type { PoseFrame } from "@/lib/pose-model";

function frameOf(x: number): PoseFrame {
  return Array.from({ length: 33 }, () => ({ x, y: x, z: 0, visibility: 1 }));
}

const frames: TimedFrame[] = [
  { tMs: 0, frame: frameOf(0) },
  { tMs: 100, frame: frameOf(0.1) },
  { tMs: 250, frame: frameOf(0.25) },
];

describe("nearestFrameIndex", () => {
  it("finds the closest frame in time", () => {
    expect(nearestFrameIndex(frames, 0)).toBe(0);
    expect(nearestFrameIndex(frames, 120)).toBe(1);
    expect(nearestFrameIndex(frames, 240)).toBe(2);
  });

  it("returns -1 for an empty list", () => {
    expect(nearestFrameIndex([], 100)).toBe(-1);
  });
});

describe("poseAt", () => {
  it("returns the pose at the nearest frame", () => {
    expect(poseAt(frames, 90)?.[0]?.x).toBeCloseTo(0.1, 5);
  });
  it("returns null when there are no frames", () => {
    expect(poseAt([], 0)).toBeNull();
  });
});

describe("landmarkPoint", () => {
  it("returns a point for a visible landmark", () => {
    const frame = frameOf(0.4);
    expect(landmarkPoint(frame, 0)).toEqual({ x: 0.4, y: 0.4 });
  });

  it("returns null below the visibility floor", () => {
    const frame: PoseFrame = [{ x: 0.5, y: 0.5, z: 0, visibility: 0.2 }];
    expect(landmarkPoint(frame, 0)).toBeNull();
  });

  it("returns null for a missing landmark", () => {
    expect(landmarkPoint([], 5)).toBeNull();
  });
});

describe("cropToPoses", () => {
  const pose = (x0: number, y0: number, x1: number, y1: number): PoseFrame =>
    Array.from({ length: 33 }, (_, i) => ({
      x: i % 2 ? x1 : x0,
      y: i % 2 ? y1 : y0,
      z: 0,
      visibility: 1,
    }));

  it("zooms to a small body, undistorted and inside the picture", () => {
    // A golfer a quarter of the height of a 9:16 clip.
    const c = cropToPoses([pose(0.2, 0.45, 0.4, 0.7)], 9 / 16, 0.65);
    expect(c.h).toBeLessThan(0.5);
    expect((c.w * (9 / 16)) / c.h).toBeCloseTo(0.65);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.x).toBeLessThan(0.2);
    expect(c.x + c.w).toBeGreaterThan(0.4);
    expect(c.y).toBeLessThan(0.45);
    expect(c.y + c.h).toBeGreaterThan(0.7);
  });

  it("holds every pose, so the background stays put between frames", () => {
    const c = cropToPoses(
      [pose(0.1, 0.4, 0.3, 0.7), pose(0.5, 0.4, 0.7, 0.7)],
      1,
      1,
    );
    expect(c.x).toBeLessThanOrEqual(0.1);
    expect(c.x + c.w).toBeGreaterThanOrEqual(0.7);
  });

  it("adds no blank bands around a body that already fills the picture", () => {
    const c = cropToPoses([pose(0.3, 0.1, 0.6, 0.9)], 16 / 9, 0.65);
    expect(c.y).toBeCloseTo(0);
    expect(c.h).toBeCloseTo(1);
  });

  it("falls back to the whole picture with no visible body", () => {
    const hidden = pose(0, 0, 1, 1).map((p) => ({ ...p, visibility: 0 }));
    const c = cropToPoses([hidden], 1, 1);
    expect(c).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});
