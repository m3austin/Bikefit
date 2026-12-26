/*
 * The golf side of the club path trace: what stretch of the clip and what part
 * of the picture to capture, and how to read the path the kernel traced.
 * Pure; no React or DOM. Design:
 * docs/superpowers/specs/2026-12-25-golf-club-path-design.md
 */

import type { Point2 } from "@/lib/kernel/geometry";
import { landmarkPoint } from "@/lib/kernel/keyframes";
import type { PathPoint } from "@/lib/kernel/object-path";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";

export const CLUB_PATH = {
  /** PLACEHOLDER: time kept before the takeaway and after impact. */
  padMs: 100,
  /** PLACEHOLDER: sampling step, one sample of a 60 fps clip. */
  stepMs: 1000 / 60,
  /** PLACEHOLDER: most samples in the window, to bound memory and time. */
  maxSamples: 90,
  /** PLACEHOLDER: longest side of a captured picture, in pixels. */
  maxSidePx: 640,
  /** PLACEHOLDER: club reach beyond the body, in torso lengths, each side. */
  reachSide: 2.6,
  /** PLACEHOLDER: club reach above the body, in torso lengths. */
  reachUp: 2.2,
  /** PLACEHOLDER: room below the feet, in torso lengths. */
  reachDown: 0.3,
  /** PLACEHOLDER: how near its starting spot the club head must come back to
   * count as returned, in torso lengths. */
  returnRadius: 0.35,
  /** PLACEHOLDER: smallest gap from the impact mark worth mentioning. */
  impactGapMs: 20,
  /** PLACEHOLDER: how far past the captured frames a mark may sit, about one
   * frame of a 30 fps clip. */
  edgeMs: 35,
} as const;

export type ClubWindow = { fromMs: number; toMs: number };

export function clubWindow(
  marks: { takeaway: number; impact: number },
  clipEndMs: number,
): ClubWindow {
  return {
    fromMs: Math.max(0, marks.takeaway - CLUB_PATH.padMs),
    toMs: Math.min(clipEndMs, marks.impact + CLUB_PATH.padMs),
  };
}

/** Times to seek to: the window, plus one sample on each side so its first
 * and last frames have neighbors. */
export function sampleTimes(window: ClubWindow, clipEndMs: number): number[] {
  const span = window.toMs - window.fromMs;
  const step = Math.max(CLUB_PATH.stepMs, span / (CLUB_PATH.maxSamples - 1));
  const count = Math.floor(span / step + 1e-6) + 1;
  return Array.from({ length: count + 2 }, (_, i) =>
    Math.min(clipEndMs, Math.max(0, window.fromMs + (i - 1) * step)),
  );
}

/** The frame on screen at a time: the last one seen by then. */
export function frameAt(
  frames: ReadonlyArray<{ fromMs: number }>,
  tMs: number,
): number {
  let at = 0;
  frames.forEach((f, i) => {
    if (f.fromMs <= tMs + 1) at = i;
  });
  return at;
}

/** A rectangle in normalized picture coordinates. */
export type Region = { x: number; y: number; w: number; h: number };

/** Shoulder-middle to hip-middle, as a fraction of picture height. */
export function torsoLength(pose: PoseFrame, aspect: number): number | null {
  const mid = (a: number, b: number) => {
    const p = landmarkPoint(pose, a);
    const q = landmarkPoint(pose, b);
    return p && q ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : null;
  };
  const s = mid(LANDMARK.LEFT_SHOULDER, LANDMARK.RIGHT_SHOULDER);
  const h = mid(LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP);
  if (!s || !h) return null;
  return Math.hypot((s.x - h.x) * aspect, s.y - h.y) || null;
}

/** The body over the whole window plus the club's reach, inside the picture.
 * `torso` is in picture heights, so widths divide by the aspect. */
export function pictureRegion(
  poses: readonly PoseFrame[],
  aspect: number,
  torso: number,
): Region | null {
  const points = poses.flatMap((pose) =>
    pose.flatMap((_, i) => landmarkPoint(pose, i) ?? []),
  );
  if (points.length === 0) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const side = (CLUB_PATH.reachSide * torso) / aspect;
  const x = Math.max(0, Math.min(...xs) - side);
  const y = Math.max(0, Math.min(...ys) - CLUB_PATH.reachUp * torso);
  const w = Math.min(1, Math.max(...xs) + side) - x;
  const h = Math.min(1, Math.max(...ys) + CLUB_PATH.reachDown * torso) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** The visible landmarks of a pose, in pixels of the captured region. */
export function regionPose(
  pose: PoseFrame,
  region: Region,
  width: number,
  height: number,
): (Point2 | null)[] {
  return pose.map((_, i) => {
    const p = landmarkPoint(pose, i);
    return p
      ? {
          x: ((p.x - region.x) / region.w) * width,
          y: ((p.y - region.y) / region.h) * height,
        }
      : null;
  });
}

/** Where the club swings from: between the wrists, or the one that shows. */
export function pivotOf(pose: ReadonlyArray<Point2 | null>): Point2 | null {
  const l = pose[LANDMARK.LEFT_WRIST] ?? null;
  const r = pose[LANDMARK.RIGHT_WRIST] ?? null;
  if (l && r) return { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
  return l ?? r;
}

export type PathRun = {
  phase: "back" | "down";
  /** False when either end of a step in the run is a guess. */
  solid: boolean;
  points: PathPoint[];
};

/** The part of the path worth drawing, as unbroken lines of one phase and one
 * certainty. Only between the first and last tap: outside them the club is
 * often still or gone, and the trace drifts onto something else. */
export function shownPath(
  path: readonly PathPoint[],
  topMs: number,
): { points: PathPoint[]; runs: PathRun[] } {
  const known = (p: PathPoint) => p.kind !== "estimate";
  const tapped = (p: PathPoint) => p.kind === "tapped";
  const first = path.findIndex(tapped);
  if (first < 0) return { points: [], runs: [] };
  const last = path.length - 1 - [...path].reverse().findIndex(tapped);
  const points = path.slice(first, last + 1);
  const runs: PathRun[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const phase = b.tMs <= topMs + 1 ? "back" : "down";
    const solid = known(a) && known(b);
    const run = runs[runs.length - 1];
    if (run && run.phase === phase && run.solid === solid) run.points.push(b);
    else runs.push({ phase, solid, points: [a, b] });
  }
  return { points, runs };
}

/** The guesses between takeaway and impact, inside what is drawn. */
export function guesses(
  path: readonly PathPoint[],
  marks: { takeaway: number; impact: number },
): PathPoint[] {
  return shownPath(path, 0).points.filter(
    (p) =>
      p.kind === "estimate" &&
      p.tMs >= marks.takeaway &&
      p.tMs <= marks.impact,
  );
}

/** The weakest guess, other than the frame already on screen: the head may be
 * hidden there, and the golfer needs a way on. */
export function leastSure(
  guessed: readonly PathPoint[],
  currentIndex: number,
): PathPoint | null {
  return guessed.reduce<PathPoint | null>(
    (worst, p) =>
      p.index !== currentIndex && (!worst || p.margin < worst.margin)
        ? p
        : worst,
    null,
  );
}

/** Whether a mark now sits outside the stretch that was captured. */
export function marksMissing(
  frames: ReadonlyArray<{ fromMs: number }>,
  marks: { takeaway: number; impact: number },
): boolean {
  const first = frames[0];
  const last = frames[frames.length - 1];
  return (
    !first ||
    !last ||
    marks.takeaway < first.fromMs - CLUB_PATH.edgeMs ||
    marks.impact > last.fromMs + CLUB_PATH.edgeMs
  );
}

/** After the top, the sure point nearest to where the club head was at
 * takeaway; null when it never comes back close. */
export function closestReturn(
  path: readonly PathPoint[],
  takeawayMs: number,
  topMs: number,
  bodyScale: number,
): PathPoint | null {
  const gap = (p: PathPoint) => Math.abs(p.tMs - takeawayMs);
  const start = path.reduce<PathPoint | null>(
    (best, p) => (!best || gap(p) < gap(best) ? p : best),
    null,
  );
  if (!start) return null;
  let best: PathPoint | null = null;
  let bestDistance = CLUB_PATH.returnRadius * bodyScale;
  for (const p of path) {
    if (p.tMs <= topMs || p.kind === "estimate") continue;
    const d = Math.hypot(p.x - start.x, p.y - start.y);
    if (d <= bestDistance) {
      best = p;
      bestDistance = d;
    }
  }
  return best;
}
