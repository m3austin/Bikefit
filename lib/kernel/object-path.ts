/*
 * Kernel object path (SportFits): where a small held object went across a run
 * of frames, from a few tapped positions. Pure; no React, DOM, or MediaPipe.
 *
 * Per frame, blobs that are moving right now become candidates. The path is the
 * cheapest run of one candidate per frame, tapped frames fixed, and each
 * point's margin says how much worse things get if it were somewhere else.
 */

import type { Point2 } from "@/lib/kernel/geometry";

export type RgbaImage = { width: number; height: number; data: Uint8ClampedArray };
export type Rgb = readonly [number, number, number];
export type PathCandidate = { x: number; y: number; motion: number; color: Rgb; beyond: number };
export type PathFrame = { tMs: number; pivot: Point2 | null; candidates: readonly PathCandidate[] };
export type PathTap = { index: number; x: number; y: number; color: Rgb };
export type PathPoint = {
  index: number;
  tMs: number;
  x: number;
  y: number;
  kind: "tapped" | "sure" | "estimate";
  margin: number;
};

/* PLACEHOLDER: every value here is an unsourced engineering tuning taken from
 * one real clip. Sizes marked "body" are multiples of bodyScale. */
export const OBJECT_PATH = {
  blurRadiusBody: 0.048,
  minBlurRadius: 2,
  maxCandidates: 24,
  minMotion: 2,
  /** Peak suppression half size, in blur radii. */
  suppressRadii: 2,
  beyondFrom: 1.2,
  beyondTo: 1.6,
  beyondSamples: 24,
  movingFloor: 6,
  movingShare: 0.25,
  movingPercentile: 0.995,
  motionWeight: 1,
  colorWeight: 2,
  colorScale: 60,
  colorCap: 2,
  beyondWeight: 2,
  reachWeight: 4,
  reachSlack: 1.15,
  accelWeight: 1,
  accelCap: 4,
  /** Frame interval that velocities are expressed in. */
  velocityMs: 1000 / 30,
  /** A rival must be this far (body) from the chosen point to count. */
  rivalDistBody: 0.16,
  sureMargin: 1.5,
} as const;

function blurRadius(bodyScale: number): number {
  return Math.max(OBJECT_PATH.minBlurRadius, Math.round(OBJECT_PATH.blurRadiusBody * bodyScale));
}

export function averageColorAt(image: RgbaImage, at: Point2, bodyScale: number): Rgb {
  const { width, height, data } = image;
  const radius = blurRadius(bodyScale);
  const cx = Math.min(width - 1, Math.max(0, Math.round(at.x)));
  const cy = Math.min(height - 1, Math.max(0, Math.round(at.y)));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x++) {
      const o = (y * width + x) * 4;
      r += data[o]!;
      g += data[o + 1]!;
      b += data[o + 2]!;
      n++;
    }
  }
  return [r / n, g / n, b / n];
}

/** Per pixel, the smaller change to the previous and next frame, on the gray
 * mean: what is here now and was not before or after. */
function movingNow(prev: RgbaImage, current: RgbaImage, next: RgbaImage): Float32Array {
  const p = prev.data;
  const c = current.data;
  const q = next.data;
  const out = new Float32Array(current.width * current.height);
  for (let i = 0, o = 0; i < out.length; i++, o += 4) {
    const gray = c[o]! + c[o + 1]! + c[o + 2]!;
    const before = Math.abs(gray - (p[o]! + p[o + 1]! + p[o + 2]!));
    const after = Math.abs(gray - (q[o]! + q[o + 1]! + q[o + 2]!));
    out[i] = (before < after ? before : after) / 3;
  }
  return out;
}

/** Mean over a square window (clamped at the edges), via an integral image. */
function boxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += src[y * width + x]!;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1]! + row;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const total =
        sum[y1 * stride + x1]! - sum[y0 * stride + x1]! - sum[y1 * stride + x0]! + sum[y0 * stride + x0]!;
      out[y * width + x] = total / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** The level above which a pixel counts as moving, scaled to this frame. */
function movingThreshold(diff: Float32Array): number {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < diff.length; i++) histogram[diff[i]! | 0]!++;
  const wanted = OBJECT_PATH.movingPercentile * diff.length;
  let level = 0;
  for (let seen = histogram[0]!; seen < wanted && level < 255; seen += histogram[level]!) level++;
  return Math.max(OBJECT_PATH.movingFloor, OBJECT_PATH.movingShare * level);
}

/** Share of the stretch past a point, seen from the pivot, that is moving.
 * High part-way along a held object, low at its far end. */
function beyondShare(
  diff: Float32Array,
  width: number,
  height: number,
  threshold: number,
  pivot: Point2,
  x: number,
  y: number,
): number {
  const { beyondFrom, beyondTo, beyondSamples } = OBJECT_PATH;
  let hits = 0;
  for (let s = 0; s < beyondSamples; s++) {
    const a = beyondFrom + ((beyondTo - beyondFrom) * s) / (beyondSamples - 1);
    const sx = Math.round(pivot.x + (x - pivot.x) * a);
    const sy = Math.round(pivot.y + (y - pivot.y) * a);
    if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
    // Looking at the 3x3 around the sample is the same as a 1 px dilation.
    let moving = false;
    for (let ny = Math.max(0, sy - 1); !moving && ny <= Math.min(height - 1, sy + 1); ny++) {
      for (let nx = Math.max(0, sx - 1); nx <= Math.min(width - 1, sx + 1); nx++) {
        if (diff[ny * width + nx]! > threshold) {
          moving = true;
          break;
        }
      }
    }
    if (moving) hits++;
  }
  return hits / beyondSamples;
}

export function findCandidates(
  prev: RgbaImage,
  current: RgbaImage,
  next: RgbaImage,
  pivot: Point2 | null,
  bodyScale: number,
): PathCandidate[] {
  const { width, height } = current;
  const radius = blurRadius(bodyScale);
  const diff = movingNow(prev, current, next);
  const strength = boxBlur(diff, width, height, radius);
  const threshold = movingThreshold(diff);
  const half = OBJECT_PATH.suppressRadii * radius;
  const out: PathCandidate[] = [];
  while (out.length < OBJECT_PATH.maxCandidates) {
    let best = 0;
    let motion = 0;
    for (let i = 0; i < strength.length; i++) {
      if (strength[i]! > motion) {
        motion = strength[i]!;
        best = i;
      }
    }
    if (motion < OBJECT_PATH.minMotion) break;
    const x = best % width;
    const y = (best - x) / width;
    out.push({
      x,
      y,
      motion,
      color: averageColorAt(current, { x, y }, bodyScale),
      beyond: pivot ? beyondShare(diff, width, height, threshold, pivot, x, y) : 0,
    });
    for (let sy = Math.max(0, y - half); sy <= Math.min(height - 1, y + half); sy++) {
      strength.fill(0, sy * width + Math.max(0, x - half), sy * width + Math.min(width, x + half + 1));
    }
  }
  return out;
}

/** One searched frame: candidate positions and their own costs. */
type Layer = { index: number; tMs: number; x: Float64Array; y: Float64Array; cost: Float64Array };

function candidateCosts(frame: PathFrame, taps: readonly PathTap[], reach: number, bodyScale: number): Float64Array {
  const k = OBJECT_PATH;
  let strongest = 0;
  for (const c of frame.candidates) strongest = Math.max(strongest, c.motion);
  return Float64Array.from(frame.candidates, (c) => {
    let color = Infinity;
    for (const t of taps) {
      color = Math.min(color, Math.hypot(c.color[0] - t.color[0], c.color[1] - t.color[1], c.color[2] - t.color[2]));
    }
    const past = frame.pivot
      ? Math.max(0, Math.hypot(c.x - frame.pivot.x, c.y - frame.pivot.y) / bodyScale - reach)
      : 0;
    return (
      k.motionWeight * -Math.log(Math.max(1e-6, c.motion / (strongest || 1))) +
      k.colorWeight * Math.min(color / k.colorScale, k.colorCap) +
      k.beyondWeight * c.beyond +
      k.reachWeight * past
    );
  });
}

/** Acceleration cost for every (i, j, l) triple across three layers, stored at
 * (i * nb + j) * nc + l. Velocities use real frame times. */
function turnCosts(a: Layer, b: Layer, c: Layer, bodyScale: number): Float64Array {
  const na = a.x.length;
  const nb = b.x.length;
  const nc = c.x.length;
  const u = OBJECT_PATH.velocityMs / Math.max(1, b.tMs - a.tMs);
  const v = OBJECT_PATH.velocityMs / Math.max(1, c.tMs - b.tMs);
  const scale = OBJECT_PATH.accelWeight;
  const cap = OBJECT_PATH.accelCap;
  const out = new Float64Array(na * nb * nc);
  let o = 0;
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < nb; j++) {
      const vx = (b.x[j]! - a.x[i]!) * u;
      const vy = (b.y[j]! - a.y[i]!) * u;
      for (let l = 0; l < nc; l++) {
        const dx = (c.x[l]! - b.x[j]!) * v - vx;
        const dy = (c.y[l]! - b.y[j]!) * v - vy;
        const accel = Math.sqrt(dx * dx + dy * dy) / bodyScale;
        out[o++] = scale * (accel < cap ? accel : cap);
      }
    }
  }
  return out;
}

/** Cheapest path (one candidate per layer) and, per layer, the cheapest path
 * cost through each candidate (forward plus backward pass over pair states). */
function solve(layers: readonly Layer[], bodyScale: number): { path: number[]; through: Float64Array[] } {
  const n = layers.length;
  if (n === 1) return { path: [0], through: [layers[0]!.cost] };

  // forward[k][i * size(k) + j]: best cost ending with i at k-1 and j at k.
  const forward: Float64Array[] = [new Float64Array(0)];
  const backPointer: Int32Array[] = [new Int32Array(0), new Int32Array(0)];
  const turns: Float64Array[] = [new Float64Array(0), new Float64Array(0)];
  const first = layers[0]!;
  const second = layers[1]!;
  const start = new Float64Array(first.x.length * second.x.length);
  first.cost.forEach((a, i) => second.cost.forEach((b, j) => (start[i * second.x.length + j] = a + b)));
  forward.push(start);

  for (let k = 2; k < n; k++) {
    const a = layers[k - 2]!;
    const b = layers[k - 1]!;
    const c = layers[k]!;
    const na = a.x.length;
    const nb = b.x.length;
    const nc = c.x.length;
    const turn = turnCosts(a, b, c, bodyScale);
    const before = forward[k - 1]!;
    const now = new Float64Array(nb * nc).fill(Infinity);
    const from = new Int32Array(nb * nc);
    for (let i = 0; i < na; i++) {
      for (let j = 0; j < nb; j++) {
        const soFar = before[i * nb + j]!;
        for (let l = 0; l < nc; l++) {
          const total = soFar + turn[(i * nb + j) * nc + l]!;
          if (total < now[j * nc + l]!) {
            now[j * nc + l] = total;
            from[j * nc + l] = i;
          }
        }
      }
    }
    for (let p = 0; p < now.length; p++) now[p]! += c.cost[p % nc]!;
    forward.push(now);
    backPointer.push(from);
    turns.push(turn);
  }

  const through: Float64Array[] = layers.map((l) => new Float64Array(l.x.length).fill(Infinity));
  let backward = new Float64Array(forward[n - 1]!.length);
  for (let k = n - 1; k >= 1; k--) {
    const b = layers[k - 1]!;
    const c = layers[k]!;
    const nb = b.x.length;
    const nc = c.x.length;
    const at = through[k]!;
    const ahead = forward[k]!;
    for (let p = 0; p < ahead.length; p++) {
      const total = ahead[p]! + backward[p]!;
      const j = p % nc;
      if (total < at[j]!) at[j] = total;
      if (k === 1) {
        const i = (p - j) / nc;
        if (total < through[0]![i]!) through[0]![i] = total;
      }
    }
    if (k === 1) break;
    const na = layers[k - 2]!.x.length;
    const turn = turns[k]!;
    const earlier = new Float64Array(na * nb).fill(Infinity);
    for (let i = 0; i < na; i++) {
      for (let j = 0; j < nb; j++) {
        let best = Infinity;
        for (let l = 0; l < nc; l++) {
          const total = turn[(i * nb + j) * nc + l]! + c.cost[l]! + backward[j * nc + l]!;
          if (total < best) best = total;
        }
        earlier[i * nb + j] = best;
      }
    }
    backward = earlier;
  }

  const last = forward[n - 1]!;
  let end = 0;
  for (let p = 1; p < last.length; p++) if (last[p]! < last[end]!) end = p;
  const path = new Array<number>(n).fill(0);
  path[n - 1] = end % layers[n - 1]!.x.length;
  path[n - 2] = Math.floor(end / layers[n - 1]!.x.length);
  for (let k = n - 1; k >= 2; k--) {
    path[k - 2] = backPointer[k]![path[k - 1]! * layers[k]!.x.length + path[k]!]!;
  }
  return { path, through };
}

export function tracePath(
  frames: readonly PathFrame[],
  taps: readonly PathTap[],
  bodyScale: number,
): PathPoint[] {
  const tapped = new Map<number, PathTap>();
  for (const t of taps) if (frames[t.index]) tapped.set(t.index, t);
  if (tapped.size === 0) return [];
  const used = [...tapped.values()];

  let farthest = 0;
  for (const t of used) {
    const pivot = frames[t.index]!.pivot;
    if (pivot) farthest = Math.max(farthest, Math.hypot(t.x - pivot.x, t.y - pivot.y) / bodyScale);
  }
  const reach = farthest > 0 ? OBJECT_PATH.reachSlack * farthest : Infinity;

  // Frames where nothing moved stay out of the search.
  const layers: Layer[] = [];
  frames.forEach((frame, index) => {
    const tap = tapped.get(index);
    const spots: readonly Point2[] = tap ? [tap] : frame.candidates;
    if (spots.length === 0) return;
    layers.push({
      index,
      tMs: frame.tMs,
      x: Float64Array.from(spots, (s) => s.x),
      y: Float64Array.from(spots, (s) => s.y),
      cost: tap ? new Float64Array(1) : candidateCosts(frame, used, reach, bodyScale),
    });
  });

  const { path, through } = solve(layers, bodyScale);
  const best = Math.min(...through[layers.length - 1]!);
  const rival = OBJECT_PATH.rivalDistBody * bodyScale;
  const solved: PathPoint[] = layers.map((layer, k) => {
    const x = layer.x[path[k]!]!;
    const y = layer.y[path[k]!]!;
    let margin = Infinity;
    through[k]!.forEach((cost, j) => {
      if (Math.hypot(layer.x[j]! - x, layer.y[j]! - y) > rival) margin = Math.min(margin, cost - best);
    });
    // Nothing to compare with is no evidence, not strong evidence.
    margin = Number.isFinite(margin) ? Math.max(0, margin) : 0;
    const kind = tapped.has(layer.index) ? "tapped" : margin >= OBJECT_PATH.sureMargin ? "sure" : "estimate";
    return { index: layer.index, tMs: layer.tMs, x, y, kind, margin };
  });

  // Fill the rest between solved neighbours, holding the ends.
  let next = 0;
  return frames.map((frame, index) => {
    const after = solved[next];
    if (after?.index === index) {
      next++;
      return after;
    }
    const a = solved[next - 1] ?? after!;
    const b = after ?? a;
    const span = b.tMs - a.tMs;
    const share = span > 0 ? (frame.tMs - a.tMs) / span : 0;
    return {
      index,
      tMs: frame.tMs,
      x: a.x + (b.x - a.x) * share,
      y: a.y + (b.y - a.y) * share,
      kind: "estimate",
      margin: 0,
    };
  });
}

/** Average misfit per frame of a traced path, for choosing between paths: how
 * weakly it moves, how far its color is from the one looked for, and how
 * sharply it turns. Infinity when no point of it was seen moving. */
export function pathMisfit(
  frames: readonly PathFrame[],
  path: readonly PathPoint[],
  looksLike: Rgb,
  bodyScale: number,
): number {
  const k = OBJECT_PATH;
  let total = 0;
  let seen = 0;
  path.forEach((p, i) => {
    const { candidates } = frames[p.index]!;
    const at = candidates.find((c) => c.x === p.x && c.y === p.y);
    if (at) {
      const strongest = Math.max(...candidates.map((c) => c.motion));
      const color = Math.hypot(...at.color.map((v, n) => v - looksLike[n]!));
      total +=
        k.motionWeight * -Math.log(at.motion / strongest) +
        k.beyondWeight * at.beyond +
        k.colorWeight * Math.min(color / k.colorScale, k.colorCap);
      seen++;
    }
    const a = path[i - 2];
    const b = path[i - 1];
    if (!a || !b) return;
    const u = k.velocityMs / Math.max(1, b.tMs - a.tMs);
    const v = k.velocityMs / Math.max(1, p.tMs - b.tMs);
    const turn = Math.hypot(
      (p.x - b.x) * v - (b.x - a.x) * u,
      (p.y - b.y) * v - (b.y - a.y) * u,
    );
    total += k.accelWeight * Math.min(k.accelCap, turn / bodyScale);
  });
  return seen > 0 ? total / seen : Infinity;
}

export function sameImage(a: RgbaImage, b: RgbaImage): boolean {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}
