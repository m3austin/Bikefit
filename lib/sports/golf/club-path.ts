/*
 * The golf side of the club path trace: what stretch of the clip and what part
 * of the picture to capture, and how to read the path the kernel traced.
 * Pure; no React or DOM. Every tMs is video time. `slow` is how many times
 * slower than life the clip plays, and the lengths of time below are real.
 * Design:
 * docs/superpowers/specs/2026-12-25-golf-club-path-design.md
 */

import type { Point2 } from "@/lib/kernel/geometry";
import { landmarkPoint } from "@/lib/kernel/keyframes";
import {
  pathMisfit,
  tracePath,
  type PathCandidate,
  type PathFrame,
  type PathPoint,
  type PathTap,
} from "@/lib/kernel/object-path";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";

export const CLUB_PATH = {
  /** PLACEHOLDER: time kept before the takeaway and after impact. */
  padMs: 100,
  /** PLACEHOLDER: time kept after impact for the follow-through, and the step
   * it is sampled at. */
  followMs: 700,
  followStepMs: 1000 / 30,
  /** PLACEHOLDER: time from impact to the finish, where the club stops going
   * round. Only the first frame offered; the golfer steps from there. */
  finishMs: 400,
  /** PLACEHOLDER: sampling step, one sample of a 60 fps clip. */
  stepMs: 1000 / 60,
  /** PLACEHOLDER: most samples in the window, to bound memory and time. */
  maxSamples: 90,
  /** PLACEHOLDER: finest sampling step, one sample of a 240 fps clip. */
  fineMs: 1000 / 240,
  /** PLACEHOLDER: steps to sample at when the clip has fine frames, counted in
   * fineMs: on the way back, then from the top on. The first pair that fits
   * maxFrames is used. */
  fineSteps: [
    [4, 1],
    [4, 2],
    [8, 2],
  ],
  /** PLACEHOLDER: most pictures kept at once up to just after impact, to bound
   * memory. The follow-through adds at most 18. */
  maxFrames: 120,
  /** PLACEHOLDER: fine samples looked at just before impact, and how many of
   * them must show a new picture for the clip to have fine frames. A 60 fps
   * clip shows two in that time, a 120 fps clip four. */
  probeSamples: 8,
  probeChanges: 3,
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
  /** PLACEHOLDER: how far either side of the impact mark to look for the frame
   * where the club head passes its starting spot. */
  strikeMs: 150,
  /** PLACEHOLDER: smallest gap from the impact mark worth mentioning. */
  impactGapMs: 20,
  /** PLACEHOLDER: how far past the captured frames a mark may sit, about one
   * frame of a 30 fps clip. */
  edgeMs: 35,
  /** PLACEHOLDER: heights at which the way down is compared with the way up,
   * as shares of the rise from the start to the highest point. */
  gapHeights: [0.25, 0.4, 0.55],
  /** PLACEHOLDER: a sideways gap under this many torso lengths is no gap. */
  gapDeadZone: 0.1,
  /** PLACEHOLDER: how far, in torso lengths, the club head must start from the
   * hips to say which side the ball is on. */
  ballSideMin: 0.3,
  /** PLACEHOLDER: moving things this near a foot, in torso lengths, are the
   * shoe. In the one real clip the club head stays over 0.8 away. */
  footRadius: 0.25,
  /** PLACEHOLDER: where to look for the club head without a tap. Time before
   * and after the takeaway mark; distance from the hands and drop below them in
   * torso lengths; and motion as a share of the strongest in the frame. */
  findBeforeMs: 100,
  findAfterMs: 170,
  findReach: [1.2, 3.2],
  findBelow: 1,
  findMotion: 0.5,
  /** PLACEHOLDER: starting spots nearer than this are the same one, and the
   * most different ones tried. */
  findApart: 0.15,
  findTries: 12,
  /** PLACEHOLDER: least rise of a believable swing in torso lengths, the most
   * a club head covers in torso lengths a second (more is a jump from one thing
   * to another), and how much better the best start must fit than one that
   * follows something else. */
  findRise: 2,
  findSpeed: 160,
  findLead: 0.25,
} as const;

export type ClubWindow = { fromMs: number; toMs: number };

export function clubWindow(
  marks: { takeaway: number; impact: number },
  clipEndMs: number,
  slow: number,
): ClubWindow {
  return {
    fromMs: Math.max(0, marks.takeaway - CLUB_PATH.padMs * slow),
    toMs: Math.min(clipEndMs, marks.impact + CLUB_PATH.padMs * slow),
  };
}

/** Times to seek to: the window, plus one sample on each side so its first
 * and last frames have neighbors. */
export function sampleTimes(
  window: ClubWindow,
  clipEndMs: number,
  slow: number,
): number[] {
  const span = window.toMs - window.fromMs;
  const step = Math.max(
    CLUB_PATH.stepMs * slow,
    span / (CLUB_PATH.maxSamples - 1),
  );
  const count = Math.floor(span / step + 1e-6) + 1;
  return Array.from({ length: count + 2 }, (_, i) =>
    Math.min(clipEndMs, Math.max(0, window.fromMs + (i - 1) * step)),
  );
}

/** Times to seek to after the window, through the follow-through. */
export function followTimes(
  window: ClubWindow,
  impactMs: number,
  clipEndMs: number,
  slow: number,
): number[] {
  const end = Math.min(clipEndMs, impactMs + CLUB_PATH.followMs * slow);
  const step = CLUB_PATH.followStepMs * slow;
  const count = Math.max(0, Math.floor((end - window.toMs) / step + 1e-6));
  return Array.from({ length: count }, (_, i) => window.toMs + (i + 1) * step);
}

/** The frame to offer for the finish, or null when the clip stops too soon
 * after impact to hold a follow-through. */
export function finishFrame(
  frames: ReadonlyArray<{ fromMs: number }>,
  impactMs: number,
  slow: number,
): number | null {
  const at = frameAt(frames, impactMs + CLUB_PATH.finishMs * slow);
  return isFollowThrough(frames[at]?.fromMs ?? 0, impactMs, slow) ? at : null;
}

/** The frame near the impact mark where something moves fastest through the spot
 * the club head started from, or null when nothing does. */
export function strikeFrame(
  frames: readonly PathFrame[],
  start: Point2,
  impactMs: number,
  bodyScale: number,
  slow: number,
): number | null {
  const near = CLUB_PATH.returnRadius * bodyScale;
  let best: number | null = null;
  let fastest = 0;
  frames.forEach((f, i) => {
    if (Math.abs(f.tMs - impactMs) > CLUB_PATH.strikeMs * slow) return;
    for (const c of f.candidates) {
      if (
        c.motion > fastest &&
        Math.hypot(c.x - start.x, c.y - start.y) <= near
      ) {
        fastest = c.motion;
        best = i;
      }
    }
  });
  return best;
}

/** A spot the club head may have started from. */
export type ClubStart = PathTap & { share: number };

/** Low, club-length away from the hands and moving at the takeaway: the club
 * head moves before the body does. Strongest first, one per spot. */
export function clubStarts(
  frames: readonly PathFrame[],
  takeawayMs: number,
  bodyScale: number,
  slow: number,
): ClubStart[] {
  const { findBeforeMs, findAfterMs, findReach, findBelow } = CLUB_PATH;
  const found: ClubStart[] = [];
  frames.forEach(({ tMs, pivot, candidates }, index) => {
    if (
      !pivot ||
      tMs < takeawayMs - findBeforeMs * slow ||
      tMs > takeawayMs + findAfterMs * slow
    ) {
      return;
    }
    const strongest = Math.max(...candidates.map((c) => c.motion));
    for (const { x, y, motion, color } of candidates) {
      const reach = Math.hypot(x - pivot.x, y - pivot.y) / bodyScale;
      const share = motion / strongest;
      if (
        share >= CLUB_PATH.findMotion &&
        reach >= findReach[0] &&
        reach <= findReach[1] &&
        y >= pivot.y + findBelow * bodyScale
      ) {
        found.push({ index, x, y, color, share });
      }
    }
  });
  const apart = CLUB_PATH.findApart * bodyScale;
  const kept: ClubStart[] = [];
  for (const s of found.sort((a, b) => b.share - a.share)) {
    if (kept.length === CLUB_PATH.findTries) break;
    if (kept.every((k) => Math.hypot(k.x - s.x, k.y - s.y) > apart)) kept.push(s);
  }
  return kept;
}

/** The two taps a start stands for, the path they give, and how badly the swing
 * between them fits. */
export type ClubTry = {
  taps: [PathTap, PathTap];
  path: PathPoint[];
  misfit: number;
};

/** Whether a path moves faster than any club head. */
function jumps(
  path: readonly PathPoint[],
  bodyScale: number,
  slow: number,
): boolean {
  return path.some((p, i) => {
    const q = path[i - 1];
    return (
      q !== undefined &&
      Math.hypot(p.x - q.x, p.y - q.y) / bodyScale >
        (CLUB_PATH.findSpeed * (p.tMs - q.tMs)) / slow / 1000
    );
  });
}

/** Traces from a start back to it at the strike. Null when nothing comes back,
 * or what is traced never rises like a swing or jumps about. */
export function tryStart(
  frames: readonly PathFrame[],
  start: ClubStart,
  impactMs: number,
  bodyScale: number,
  slow: number,
): ClubTry | null {
  const index = strikeFrame(frames, start, impactMs, bodyScale, slow);
  if (index === null || index <= start.index) return null;
  const near = CLUB_PATH.returnRadius * bodyScale;
  const hit = frames[index]!.candidates
    .filter((c) => Math.hypot(c.x - start.x, c.y - start.y) <= near)
    .reduce((a, b) => (b.motion > a.motion ? b : a));
  const { x, y, color } = start;
  const taps: [PathTap, PathTap] = [
    { index: start.index, x, y, color },
    // Blurred at the strike, so it is still looked for by its color at rest.
    { index, x: hit.x, y: hit.y, color },
  ];
  const path = traceClub(frames, taps, bodyScale, slow);
  const swing = path.slice(start.index, index + 1);
  const rise = y - Math.min(...swing.map((p) => p.y));
  if (rise < CLUB_PATH.findRise * bodyScale) return null;
  if (jumps(swing, bodyScale, slow)) return null;
  const inLife = swing.map((p) => ({ ...p, tMs: p.tMs / slow }));
  return { taps, path, misfit: pathMisfit(frames, inLife, color, bodyScale) };
}

/** The best try, or null when one that follows something else fits nearly as
 * well: a confident line behind the wrong thing is worse than asking. */
export function pickTry(
  tries: readonly ClubTry[],
  bodyScale: number,
): ClubTry | null {
  const best = tries.reduce<ClubTry | null>(
    (a, b) => (!a || b.misfit < a.misfit ? b : a),
    null,
  );
  if (!best) return null;
  /** Whether a try starts on the path another one follows. */
  const on = ({ path }: ClubTry, { taps: [s] }: ClubTry) => {
    const p = path[s.index]!;
    return Math.hypot(s.x - p.x, s.y - p.y) <= CLUB_PATH.returnRadius * bodyScale;
  };
  const rival = tries.some(
    (t) =>
      t.misfit < best.misfit + CLUB_PATH.findLead && !on(best, t) && !on(t, best),
  );
  return rival ? null : best;
}

/** The points a found path is drawn from: where it starts, the strike, and the
 * finish when the club could be followed that far. */
export function foundTaps(
  frames: ReadonlyArray<{ tMs: number; fromMs: number }>,
  { taps: [start, strike], path }: ClubTry,
  takeawayMs: number,
  bodyScale: number,
  slow: number,
): PathTap[] {
  const asTap = ({ index, x, y }: PathPoint): PathTap => ({
    index,
    x,
    y,
    color: start.color,
  });
  // The line starts at the takeaway mark when the club head is known there, or
  // was found a little later and had not gone anywhere yet.
  const mark = path[frameAt(frames, takeawayMs)]!;
  const fromMark =
    mark.kind === "sure" ||
    (mark.index < start.index &&
      Math.hypot(mark.x - start.x, mark.y - start.y) <=
        CLUB_PATH.returnRadius * bodyScale);
  const strikeMs = frames[strike.index]!.tMs;
  const until = finishFrame(frames, strikeMs, slow) ?? strike.index;
  const finish = path
    .slice(strike.index, until + 1)
    .filter((p) => p.kind === "sure" && isFollowThrough(p.tMs, strikeMs, slow))
    .at(-1);
  const followed =
    finish && !jumps(path.slice(strike.index, finish.index + 1), bodyScale, slow);
  return [
    fromMark ? asTap(mark) : start,
    strike,
    ...(followed ? [asTap(finish)] : []),
  ];
}

/** Far enough past impact to be the follow-through, not the strike. */
export function isFollowThrough(
  tMs: number,
  impactMs: number,
  slow: number,
): boolean {
  return tMs > impactMs + 2 * CLUB_PATH.padMs * slow;
}

/** Times that show whether the clip has more than 60 real frames a second. */
export function probeTimes(impactMs: number, slow: number): number[] {
  return Array.from({ length: CLUB_PATH.probeSamples + 1 }, (_, i) =>
    Math.max(
      0,
      impactMs - (CLUB_PATH.probeSamples - i) * CLUB_PATH.fineMs * slow,
    ),
  );
}

/** Like sampleTimes, for a clip with fine frames: closer together on the way
 * down. Counted out from impact, where the club is fastest, so the times there
 * are evenly spaced. */
export function fineTimes(
  window: ClubWindow,
  marks: { top: number; impact: number },
  clipEndMs: number,
  slow: number,
): number[] {
  const { fineMs, fineSteps, maxFrames } = CLUB_PATH;
  for (const [back, down] of fineSteps) {
    const step = (t: number) =>
      fineMs * slow * (t <= marks.top ? back : down);
    const times = [marks.impact];
    for (let t = marks.impact; t <= window.toMs; ) times.push((t += step(t)));
    for (let t = marks.impact; t >= window.fromMs; ) times.push((t -= step(t)));
    // The takeaway and top marks can each add a picture.
    if (times.length + 2 <= maxFrames) {
      return times
        .map((t) => Math.min(clipEndMs, Math.max(0, t)))
        .sort((a, b) => a - b);
    }
  }
  return sampleTimes(window, clipEndMs, slow);
}

/** The traced path, in video time. The kernel works out speeds, so it is given
 * real time. */
export function traceClub(
  frames: readonly PathFrame[],
  taps: readonly PathTap[],
  bodyScale: number,
  slow: number,
): PathPoint[] {
  return tracePath(
    frames.map((f) => ({ ...f, tMs: f.tMs / slow })),
    taps,
    bodyScale,
  ).map((p) => ({ ...p, tMs: frames[p.index]!.tMs }));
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

const FEET = [
  LANDMARK.LEFT_ANKLE,
  LANDMARK.RIGHT_ANKLE,
  LANDMARK.LEFT_HEEL,
  LANDMARK.RIGHT_HEEL,
  LANDMARK.LEFT_FOOT_INDEX,
  LANDMARK.RIGHT_FOOT_INDEX,
];

/** The moving things that are not on a foot: shoes move at impact too, and the
 * trace would take a detour through them. */
export function offFeet(
  candidates: readonly PathCandidate[],
  pose: ReadonlyArray<Point2 | null>,
  bodyScale: number,
): PathCandidate[] {
  const near = CLUB_PATH.footRadius * bodyScale;
  return candidates.filter((c) =>
    FEET.every((i) => {
      const foot = pose[i];
      return !foot || Math.hypot(c.x - foot.x, c.y - foot.y) > near;
    }),
  );
}

export type PathRun = {
  phase: "back" | "down" | "through";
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
  impactMs: number,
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
    const phase =
      b.tMs <= topMs + 1 ? "back" : b.tMs <= impactMs + 1 ? "down" : "through";
    const solid = known(a) && known(b);
    const run = runs[runs.length - 1];
    if (run && run.phase === phase && run.solid === solid) run.points.push(b);
    else runs.push({ phase, solid, points: [a, b] });
  }
  return { points, runs };
}

/** The guesses from takeaway on, among the points that are drawn. */
export function guesses(
  points: readonly PathPoint[],
  takeawayMs: number,
): PathPoint[] {
  return points.filter((p) => p.kind === "estimate" && p.tMs >= takeawayMs);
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
  slow: number,
): boolean {
  const edge = CLUB_PATH.edgeMs * slow;
  const first = frames[0];
  const last = frames[frames.length - 1];
  return (
    !first ||
    !last ||
    marks.takeaway < first.fromMs - edge ||
    marks.impact > last.fromMs + edge
  );
}

/** From the top to `untilMs`, the sure point nearest to where the club head was
 * at takeaway; null when it never comes back close. */
export function closestReturn(
  path: readonly PathPoint[],
  takeawayMs: number,
  topMs: number,
  untilMs: number,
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
    if (p.tMs <= topMs || p.tMs > untilMs || p.kind === "estimate") continue;
    const d = Math.hypot(p.x - start.x, p.y - start.y);
    if (d <= bestDistance) {
      best = p;
      bestDistance = d;
    }
  }
  return best;
}

/** The first point from the takeaway on that is not a guess: where the club
 * head started, and so where the ball is. */
function startPoint(
  points: readonly PathPoint[],
  takeawayAt: number,
): PathPoint | null {
  return (
    points.find((p) => p.index >= takeawayAt && p.kind !== "estimate") ?? null
  );
}

/** Where a line of points first rises through a height: how far across, or
 * the guesses that keep it from being read. Null when it never rises that far. */
function risesThrough(
  points: readonly PathPoint[],
  y: number,
): number | PathPoint[] | null {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (a.y <= y || b.y > y) continue;
    const guessed = [a, b].filter((p) => p.kind === "estimate");
    return guessed.length > 0
      ? guessed
      : a.x + ((b.x - a.x) * (a.y - y)) / (a.y - b.y);
  }
  return null;
}

export type WayDown =
  | {
      ok: true;
      /** Outside is toward the ball. Mixed: it depends on the height. */
      side: "outside" | "inside" | "same" | "mixed";
      /** Middle gap in torso lengths, positive toward the ball. */
      gap: number;
    }
  | {
      ok: false;
      why: "hips" | "points";
      /** The least sure of the guesses in the way, where a tap would help. */
      guess: PathPoint | null;
    };

/** Down the line: how far the way down sits from the way up. `points` are the
 * drawn ones; the two marks are frame numbers. */
export function compareWayDown(
  points: readonly PathPoint[],
  frames: ReadonlyArray<{ pose: ReadonlyArray<Point2 | null> }>,
  at: { takeaway: number; impact: number },
  bodyScale: number,
): WayDown {
  const start = startPoint(points, at.takeaway);
  if (!start) return { ok: false, why: "points", guess: null };
  const pose = frames[start.index]?.pose ?? [];
  const l = pose[LANDMARK.LEFT_HIP];
  const r = pose[LANDMARK.RIGHT_HIP];
  if (!l || !r) return { ok: false, why: "hips", guess: null };
  const reach = start.x - (l.x + r.x) / 2;
  if (Math.abs(reach) < CLUB_PATH.ballSideMin * bodyScale) {
    return { ok: false, why: "hips", guess: null };
  }

  const swing = points.filter(
    (p) => p.index >= start.index && p.index <= at.impact,
  );
  const highest = swing.reduce((best, p) => (p.y < best.y ? p : best), start);
  const up = swing.filter((p) => p.index <= highest.index);
  // Read backwards, the last fall through a height is the first rise.
  const down = swing.filter((p) => p.index >= highest.index).reverse();
  /** Per height that cannot be read yet, the guesses that would fix it. */
  const inTheWay: PathPoint[][] = [];
  const gaps: number[] = [];
  for (const share of CLUB_PATH.gapHeights) {
    const y = start.y + (highest.y - start.y) * share;
    const a = risesThrough(up, y);
    const b = risesThrough(down, y);
    if (typeof a === "number" && typeof b === "number") {
      gaps.push(((b - a) * Math.sign(reach)) / bodyScale);
    } else if (a !== null && b !== null) {
      inTheWay.push([a, b].flatMap((c) => (typeof c === "number" ? [] : c)));
    }
  }
  gaps.sort((a, b) => a - b);
  if (gaps.length < 2) {
    // The height that takes the fewest taps to make readable.
    const nearest = inTheWay.sort((a, b) => a.length - b.length)[0] ?? [];
    return { ok: false, why: "points", guess: leastSure(nearest, -1) };
  }

  const half = gaps.length / 2;
  const gap = (gaps[Math.ceil(half) - 1]! + gaps[Math.floor(half)]!) / 2;
  const zone = CLUB_PATH.gapDeadZone;
  const side =
    gaps[0]! < -zone && gaps[gaps.length - 1]! > zone
      ? "mixed"
      : Math.abs(gap) <= zone
        ? "same"
        : gap > 0
          ? "outside"
          : "inside";
  return { ok: true, side, gap };
}
