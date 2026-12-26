/*
 * Kernel key-frame model (SportFits): the shape a sport hands the dashboard
 * so it can show the moments the analysis keyed on, with a stick-figure
 * overlay illustrating the exact angles measured. Pure; no React or DOM.
 *
 * The skeleton is drawn from the pose landmarks alone, so a key frame renders
 * even if the video pixels cannot be recaptured; the real frame, when it can
 * be grabbed, sits behind the figure as an enhancement.
 */

import type { Point2 } from "@/lib/kernel/geometry";
import type { ScoreTone } from "@/lib/kernel/scoring";
import type { TimedFrame } from "@/lib/kernel/tracking";
import type { PoseFrame } from "@/lib/pose-model";

/** One measured angle to draw over a key frame. Three landmark indices mark
 * an interior angle at the middle joint; two mark a segment (a lean). */
export type AngleHighlight = {
  /** Human label, e.g. "Knee bend" or "Spine angle". */
  label: string;
  /** The measured value already formatted, e.g. "18°". */
  valueText: string;
  /** Landmark indices: [a, b, c] interior angle at b, or [a, b] a segment. */
  points: number[];
  /** Draw through these normalized points instead, for a measurement taken
   * between landmarks (the midpoint of both shoulders, say). */
  path?: Point2[];
  tone: ScoreTone;
};

export type KeyFrameSpec = {
  tMs: number;
  /** Phase or moment name, e.g. "Impact", "Footstrike", "Bottom". */
  label: string;
  /** Plain one-liner: what this moment is. */
  caption?: string;
  /** The pose at this moment (drives the skeleton). */
  landmarks: PoseFrame;
  highlights: AngleHighlight[];
};

/** The index of the timed frame nearest a target time, or -1 when empty. */
export function nearestFrameIndex(
  frames: readonly TimedFrame[],
  tMs: number,
): number {
  let best = -1;
  let bestGap = Infinity;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f) continue;
    const gap = Math.abs(f.tMs - tMs);
    if (gap < bestGap) {
      bestGap = gap;
      best = i;
    }
  }
  return best;
}

/** The pose at the frame nearest a time, or null when there is none. */
export function poseAt(
  frames: readonly TimedFrame[],
  tMs: number,
): PoseFrame | null {
  const i = nearestFrameIndex(frames, tMs);
  return i < 0 ? null : (frames[i]?.frame ?? null);
}

/** A visible landmark as a point, or null if missing/low-confidence-nulled
 * upstream. Coordinates stay normalized (0-1); the renderer scales them. */
export function landmarkPoint(
  frame: PoseFrame,
  index: number,
  floor = 0.5,
): Point2 | null {
  const lm = frame[index];
  if (!lm || (lm.visibility ?? 0) < floor) return null;
  return { x: lm.x, y: lm.y };
}

/** A rectangle in normalized picture coordinates. It may run past the picture
 * edge when the picture is too narrow for the box it will be drawn in. */
export type PictureCrop = { x: number; y: number; w: number; h: number };

/** Room left around the body, as a fraction of its larger drawn side: the
 * usual amount, and the least when the body already fills the picture. */
const CROP_MARGIN = 0.25;
const MIN_CROP_MARGIN = 0.05;

/**
 * The part of the picture to show so the bodies fill a drawing box of the
 * given shape, undistorted. One crop holds every pose, so the background stays
 * put and movement between frames is real movement.
 * ponytail: an athlete who crosses the picture gets a wide crop; crop per
 * frame if a travelling sport needs it tighter.
 */
export function cropToPoses(
  poses: readonly PoseFrame[],
  pictureAspect: number,
  boxAspect: number,
): PictureCrop {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const pose of poses) {
    for (let i = 0; i < pose.length; i++) {
      const p = landmarkPoint(pose, i);
      if (!p) continue;
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  if (!(x1 > x0) || !(y1 > y0)) return { x: 0, y: 0, w: 1, h: 1 };

  // Heights drive the size; widths convert through the two shapes. The margin
  // gives way before the crop runs past the picture and shows blank bands.
  const body = Math.max(y1 - y0, ((x1 - x0) * pictureAspect) / boxAspect);
  const inPicture = Math.min(1, pictureAspect / boxAspect);
  const h = Math.min(
    body * (1 + 2 * CROP_MARGIN),
    Math.max(body * (1 + 2 * MIN_CROP_MARGIN), inPicture),
  );
  const w = (h * boxAspect) / pictureAspect;
  const place = (centre: number, size: number) =>
    size >= 1
      ? (1 - size) / 2
      : Math.min(Math.max(centre - size / 2, 0), 1 - size);
  return { x: place((x0 + x1) / 2, w), y: place((y0 + y1) / 2, h), w, h };
}
