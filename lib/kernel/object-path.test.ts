import { describe, expect, it } from "vitest";
import {
  OBJECT_PATH,
  averageColorAt,
  findCandidates,
  pathMisfit,
  sameImage,
  tracePath,
  type PathCandidate,
  type PathFrame,
  type PathPoint,
  type PathTap,
  type Rgb,
  type RgbaImage,
} from "@/lib/kernel/object-path";

const W = 200;
const H = 160;
const BODY = 55;
const TOLERANCE = OBJECT_PATH.rivalDistBody * BODY;
const PIVOT = { x: 100, y: 75 };
const DARK: Rgb = [20, 20, 30];
const RED: Rgb = [210, 40, 40];
const FRAMES = 24;

function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function fill(image: RgbaImage, cx: number, cy: number, size: number, color: Rgb): void {
  const half = Math.floor(size / 2);
  for (let y = Math.round(cy) - half; y <= Math.round(cy) + half; y++) {
    for (let x = Math.round(cx) - half; x <= Math.round(cx) + half; x++) {
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
      image.data.set([color[0], color[1], color[2], 255], (y * image.width + x) * 4);
    }
  }
}

/** A static textured background with a little fresh sensor noise per frame. */
function scene(random: () => number, texture: Uint8ClampedArray): RgbaImage {
  const data = new Uint8ClampedArray(texture);
  for (let i = 0; i < data.length; i += 4) {
    const noise = (random() - 0.5) * 2;
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c]! + noise;
  }
  return { width: W, height: H, data };
}

function texture(random: () => number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < data.length; i += 4) {
    const v = 110 + random() * 90;
    data.set([v, v + 10, v - 10, 255], i);
  }
  return data;
}

/** Where the small object is at time t: an arc round the pivot. */
function arc(t: number): { x: number; y: number } {
  const a = Math.PI * (0.8 - (1.4 * t) / 800);
  return { x: PIVOT.x + 50 * Math.cos(a), y: PIVOT.y + 50 * Math.sin(a) };
}

function clip(hidden: (i: number) => boolean = () => false): PathFrame[] {
  const random = seeded(7);
  const background = texture(random);
  const images = Array.from({ length: FRAMES + 2 }, (_, k) => {
    const i = k - 1;
    const image = scene(random, background);
    fill(image, 20 + 6 * i, 14 + 2 * (i % 3), 13, RED);
    const spot = arc((i * 1000) / 30);
    if (!hidden(i)) fill(image, spot.x, spot.y, 5, DARK);
    return image;
  });
  return Array.from({ length: FRAMES }, (_, i) => ({
    tMs: (i * 1000) / 30,
    pivot: PIVOT,
    candidates: findCandidates(images[i]!, images[i + 1]!, images[i + 2]!, PIVOT, BODY),
  }));
}

const tapAt = (index: number, at: { x: number; y: number }): PathTap => ({ index, ...at, color: DARK });
const threeTaps = [2, 12, 21].map((i) => tapAt(i, arc((i * 1000) / 30)));
const miss = (p: PathPoint) => Math.hypot(p.x - arc(p.tMs).x, p.y - arc(p.tMs).y);

const spot = (x: number, y: number, motion = 10, color: Rgb = DARK): PathCandidate => ({
  x,
  y,
  motion,
  color,
  beyond: 0,
});

/** Candidates only: the true point plus two stronger-moving decoys. */
function points(fps: number): PathFrame[] {
  return Array.from({ length: Math.round(0.8 * fps) + 1 }, (_, i) => {
    const tMs = (i * 1000) / fps;
    const at = arc(tMs);
    return {
      tMs,
      pivot: PIVOT,
      candidates: [spot(20 + tMs / 8, 20, 14, RED), spot(at.x, at.y), spot(180, 140 - tMs / 10, 12)],
    };
  });
}

describe("findCandidates", () => {
  const random = seeded(3);
  const background = texture(random);
  const [a, b, c] = [40, 60, 80].map((x) => {
    const image = scene(random, background);
    fill(image, x, 90, 7, DARK);
    return image;
  });

  it("finds the moving square and ignores the static background", () => {
    const found = findCandidates(a!, b!, c!, PIVOT, BODY);
    expect(found).toHaveLength(1);
    expect(Math.hypot(found[0]!.x - 60, found[0]!.y - 90)).toBeLessThanOrEqual(TOLERANCE);
    expect(findCandidates(b!, b!, b!, PIVOT, BODY)).toEqual([]);
  });

  it("scores beyond high part-way along a moving bar and low at its end", () => {
    const [p, q, r] = [-10, 0, 10].map((shift) => {
      const image = scene(random, background);
      for (let x = 40; x <= 180; x += 3) fill(image, x, 80 + shift, 5, DARK);
      return image;
    });
    const found = findCandidates(p!, q!, r!, { x: 30, y: 80 }, BODY);
    const along = found.filter((f) => Math.abs(f.y - 80) <= 4).sort((m, n) => m.x - n.x);
    expect(along.find((f) => f.x > 60 && f.x < 110)!.beyond).toBeGreaterThan(0.9);
    expect(along[along.length - 1]!.beyond).toBeLessThan(0.1);
  });

  it("averages color with clamping at the edges", () => {
    const image = { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(80) };
    expect(averageColorAt(image, { x: -20, y: 90 }, BODY)).toEqual([80, 80, 80]);
  });
});

describe("tracePath", () => {
  it("recovers the arc from three taps despite a moving distractor", () => {
    const path = tracePath(clip(), threeTaps, BODY);
    expect(path).toHaveLength(FRAMES);
    for (const p of path) expect(miss(p)).toBeLessThanOrEqual(TOLERANCE);
    expect(path.filter((p) => p.kind === "tapped")).toHaveLength(3);
    expect(path.filter((p) => p.kind === "sure").length).toBeGreaterThan(FRAMES / 2);
  });

  it("keeps the visible frames right when the object is hidden for a while", () => {
    const hidden = (i: number) => i >= 6 && i <= 8;
    const path = tracePath(clip(hidden), threeTaps, BODY);
    expect(path).toHaveLength(FRAMES);
    // A hidden frame has no true candidate, so only visible frames are held to account.
    for (const p of path) {
      if (!hidden(p.index) && p.kind !== "estimate") expect(miss(p)).toBeLessThanOrEqual(TOLERANCE);
    }
  });

  it("gives the same answer for the same motion sampled at 30 and 60 fps", () => {
    for (const fps of [30, 60]) {
      const frames = points(fps);
      const last = frames.length - 1;
      const taps = [0, last / 2, last].map((i) => tapAt(i, arc(frames[i]!.tMs)));
      for (const p of tracePath(frames, taps, BODY)) {
        expect(miss(p)).toBe(0);
        expect(p.kind).not.toBe("estimate");
      }
    }
  });

  it("interpolates frames where nothing moved and holds the ends", () => {
    const still = new Set([0, 1, 9, 10, 11, 23, 24]);
    const frames = points(30).map((f, i) => (still.has(i) ? { ...f, candidates: [] } : f));
    const path = tracePath(frames, [4, 16].map((i) => tapAt(i, arc(frames[i]!.tMs))), BODY);
    for (const i of still) expect(path[i]).toMatchObject({ kind: "estimate", margin: 0 });
    expect(miss(path[10]!)).toBeLessThanOrEqual(TOLERANCE);
    expect(path[0]).toMatchObject({ x: path[2]!.x, y: path[2]!.y });
    expect(path[24]).toMatchObject({ x: path[22]!.x, y: path[22]!.y });
  });

  it("does not call a point sure when there was nothing to compare it with", () => {
    const frames = points(30);
    const alone = frames.map((f, i) => (i === 8 ? { ...f, candidates: f.candidates.slice(0, 1) } : f));
    const taps = [4, 12].map((i) => tapAt(i, arc(frames[i]!.tMs)));
    expect(tracePath(alone, taps, BODY)[8]).toMatchObject({ kind: "estimate", margin: 0 });
  });

  it("returns nothing without taps and copes with very short runs", () => {
    const frames = points(30);
    expect(tracePath(frames, [], BODY)).toEqual([]);
    expect(tracePath([], [tapAt(0, PIVOT)], BODY)).toEqual([]);
    expect(tracePath(frames.slice(0, 1), [tapAt(0, PIVOT)], BODY)).toHaveLength(1);
    expect(tracePath(frames.slice(0, 2), [tapAt(0, arc(0))], BODY)).toHaveLength(2);
  });

  it("lets the last tap on a frame win", () => {
    const path = tracePath(points(30), [tapAt(3, PIVOT), tapAt(3, { x: 5, y: 6 })], BODY);
    expect(path[3]).toMatchObject({ x: 5, y: 6, kind: "tapped" });
  });
});

/** The path cost, restated: what each spot costs on its own, plus how sharply
 * the velocity changes across every three searched frames. */
function bruteForce(frames: readonly PathFrame[], taps: readonly PathTap[], body: number) {
  const k = OBJECT_PATH;
  const tapped = new Map(taps.map((t) => [t.index, t]));
  const used = [...tapped.values()];
  let farthest = 0;
  for (const t of used) {
    const pivot = frames[t.index]!.pivot;
    if (pivot) farthest = Math.max(farthest, Math.hypot(t.x - pivot.x, t.y - pivot.y) / body);
  }
  const reach = farthest > 0 ? k.reachSlack * farthest : Infinity;
  const layers = frames.flatMap((frame, index) => {
    const tap = tapped.get(index);
    const strongest = Math.max(...frame.candidates.map((c) => c.motion));
    const spots = tap
      ? [{ x: tap.x, y: tap.y, cost: 0 }]
      : frame.candidates.map((c) => {
          const color = Math.min(
            ...used.map((t) => Math.hypot(...c.color.map((v, i) => v - t.color[i]!))),
          );
          const out = frame.pivot
            ? Math.hypot(c.x - frame.pivot.x, c.y - frame.pivot.y) / body
            : 0;
          const cost =
            k.motionWeight * -Math.log(c.motion / strongest) +
            k.colorWeight * Math.min(color / k.colorScale, k.colorCap) +
            k.beyondWeight * c.beyond +
            k.reachWeight * Math.max(0, out - reach);
          return { x: c.x, y: c.y, cost };
        });
    return spots.length ? [{ index, tMs: frame.tMs, spots }] : [];
  });
  const paths = layers.reduce<number[][]>(
    (acc, layer) => acc.flatMap((p) => layer.spots.map((_, j) => [...p, j])),
    [[]],
  );
  const cost = (path: readonly number[]) => {
    const at = path.map((j, i) => layers[i]!.spots[j]!);
    let total = at.reduce((sum, s) => sum + s.cost, 0);
    for (let i = 2; i < at.length; i++) {
      const velocity = (n: number, axis: "x" | "y") =>
        ((at[n]![axis] - at[n - 1]![axis]) * k.velocityMs) /
        Math.max(1, layers[n]!.tMs - layers[n - 1]!.tMs);
      const change = Math.hypot(
        velocity(i, "x") - velocity(i - 1, "x"),
        velocity(i, "y") - velocity(i - 1, "y"),
      );
      total += k.accelWeight * Math.min(change / body, k.accelCap);
    }
    return total;
  };
  return { layers, all: paths.map((path) => ({ path, cost: cost(path) })), cost };
}

describe("tracePath against brute force", () => {
  it("picks a cheapest path and reports the true margins", () => {
    const random = seeded(11);
    const int = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
    const color = (): Rgb => [int(0, 255), int(0, 255), int(0, 255)];
    const seen = { noRival: 0, sure: 0, estimate: 0 };
    for (let run = 0; run < 200; run++) {
      let tMs = 0;
      const frames: PathFrame[] = Array.from({ length: int(3, 5) }, () => {
        tMs += int(10, 90);
        const candidates: PathCandidate[] = [];
        const count = random() < 0.15 ? 0 : int(1, 4);
        for (let i = 0; i < count; i++) {
          // Sometimes right beside the first one, so it is not a rival.
          const near = i > 0 && random() < 0.3 ? candidates[0] : undefined;
          candidates.push({
            x: near ? near.x + random() * 5 : random() * W,
            y: near ? near.y + random() * 5 : random() * H,
            motion: 2 + random() * 30,
            color: color(),
            beyond: random(),
          });
        }
        return { tMs, pivot: random() < 0.2 ? null : PIVOT, candidates };
      });
      const taps = Array.from({ length: int(1, 2) }, () => ({
        index: int(0, frames.length - 1),
        x: random() * W,
        y: random() * H,
        color: color(),
      }));

      const path = tracePath(frames, taps, BODY);
      const { layers, all, cost } = bruteForce(frames, taps, BODY);
      const best = Math.min(...all.map((a) => a.cost));
      const chosen = layers.map((layer) =>
        layer.spots.findIndex((s) => s.x === path[layer.index]!.x && s.y === path[layer.index]!.y),
      );
      expect(chosen).not.toContain(-1);
      expect(cost(chosen)).toBeCloseTo(best, 8);

      layers.forEach((layer, i) => {
        const point = path[layer.index]!;
        const rivals = all.filter((a) => {
          const s = layer.spots[a.path[i]!]!;
          return Math.hypot(s.x - point.x, s.y - point.y) > TOLERANCE;
        });
        const margin = rivals.length ? Math.max(0, Math.min(...rivals.map((a) => a.cost)) - best) : 0;
        expect(point.margin).toBeCloseTo(margin, 8);
        if (taps.some((t) => t.index === layer.index)) {
          expect(point.kind).toBe("tapped");
          return;
        }
        expect(point.kind).toBe(margin >= OBJECT_PATH.sureMargin ? "sure" : "estimate");
        if (rivals.length === 0) seen.noRival++;
        if (point.kind === "sure") seen.sure++;
        else seen.estimate++;
      });
    }
    // The random cases must actually reach every branch.
    expect(Math.min(seen.noRival, seen.sure, seen.estimate)).toBeGreaterThan(10);
  });
});

describe("pathMisfit", () => {
  const at = (x: number, motion: number, gray: number): PathCandidate => ({
    x,
    y: 0,
    motion,
    color: [gray, gray, gray],
    beyond: 0,
  });
  const frames: PathFrame[] = [0, 1, 2, 3].map((i) => ({
    tMs: i * 33,
    pivot: null,
    candidates: [at(10 * i, 10, 0), at(100 + 40 * (i % 2), 5, 200)],
  }));
  const along = (n: number) =>
    frames.map(({ tMs, candidates }, index): PathPoint => ({
      index,
      tMs,
      x: candidates[n]!.x,
      y: 0,
      kind: "sure",
      margin: 2,
    }));

  it("is near zero for the strongest thing, in its color, going straight", () => {
    expect(pathMisfit(frames, along(0), [0, 0, 0], 50)).toBeCloseTo(0);
  });

  it("grows for weak motion, another color and sharp turns", () => {
    const weak = pathMisfit(frames, along(1), [200, 200, 200], 1e6);
    expect(weak).toBeCloseTo(Math.log(2));
    expect(pathMisfit(frames, along(1), [0, 0, 0], 1e6)).toBeGreaterThan(weak);
    expect(pathMisfit(frames, along(1), [200, 200, 200], 50)).toBeGreaterThan(weak);
  });

  it("is infinite when nothing on the path was seen moving", () => {
    const off = along(0).map((p) => ({ ...p, x: p.x + 1 }));
    expect(pathMisfit(frames, off, [0, 0, 0], 50)).toBe(Infinity);
  });
});

describe("sameImage", () => {
  it("compares size and every byte", () => {
    const a = { width: 2, height: 1, data: new Uint8ClampedArray(8) };
    const b = { width: 2, height: 1, data: new Uint8ClampedArray(8) };
    expect(sameImage(a, b)).toBe(true);
    b.data[7] = 1;
    expect(sameImage(a, b)).toBe(false);
    expect(sameImage(a, { ...a, width: 1, height: 2 })).toBe(false);
  });
});
