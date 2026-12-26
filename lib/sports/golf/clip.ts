/*
 * What kind of clip is this: where the swing sits in it, how much slower than
 * life it plays, and whether it looks filmed from the other side. Pure math
 * over pose frames. Design:
 * docs/superpowers/specs/2026-12-26-golf-swing-improvements-design.md
 */

import type { TimedFrame } from "@/lib/kernel/tracking";
import {
  buildSwingReport,
  computeGolfFrameMetrics,
  type SwingAnalysis,
  type SwingMarks,
  type SwingView,
} from "@/lib/sports/golf/biomechanics";

/** How many times slower than life a clip can play. */
export const SLOW_FACTORS = [1, 2, 4, 8] as const;

/** PLACEHOLDER: data-quality tunings (unsourced engineering defaults). They
 * decide how a clip is read, never what a good swing is. */
export const CLIP = {
  // PLACEHOLDER: closest spacing kept, in real ms (about 60 a second).
  sampleMs: 1000 / 60,
  // PLACEHOLDER: longest believable downswing at normal speed. Generous,
  // because most clips are not slowed.
  maxDownswingMs: 500,
  // PLACEHOLDER: and once slowed. Tighter, or a quick downswing filmed at one
  // factor would also pass at half of it.
  maxSlowedDownswingMs: 400,
  // PLACEHOLDER: a backswing shorter than this in real time is not one.
  minBackswingMs: 500,
  // PLACEHOLDER: hands must rise and fall this far, in torso lengths.
  minRise: 0.8,
  // PLACEHOLDER: other drops worth keeping, as a share of the steepest.
  rivalRate: 0.5,
  // PLACEHOLDER: real time kept before and after the strike.
  beforeMs: 4000,
  afterMs: 1500,
  // PLACEHOLDER: longest way down looked for, in video ms (8x slow motion).
  longestDownMs: 4000,
  // PLACEHOLDER: shoulder width over torso length. From behind the shoulders
  // line up (0.1 on a real clip); from the front they are wide.
  dtlMaxShoulders: 0.55,
  faceMinShoulders: 0.25,
  // PLACEHOLDER: real time either side of the takeaway that is looked at.
  viewWindowMs: 300,
} as const;

const believable = (downMs: number, slow: number): boolean =>
  downMs / slow <=
  (slow === 1 ? CLIP.maxDownswingMs : CLIP.maxSlowedDownswingMs);

/** The frames as they happened: real time, no denser than detection expects. */
function realTime(frames: readonly TimedFrame[], slow: number): TimedFrame[] {
  if (slow === 1) return [...frames];
  const out: TimedFrame[] = [];
  for (const f of frames) {
    const tMs = f.tMs / slow;
    const last = out[out.length - 1];
    if (!last || tMs - last.tMs >= CLIP.sampleMs * 0.9) {
      out.push({ ...f, tMs });
    }
  }
  return out;
}

/** The swing report for a clip playing `slow` times slower than life. Moments
 * come back in video time; durations such as time at the top are real. */
export function readSwing(
  frames: readonly TimedFrame[],
  aspect: number,
  view: SwingView,
  marks?: SwingMarks,
  slow = 1,
): SwingAnalysis {
  if (slow === 1) return buildSwingReport(frames, aspect, view, marks);
  const out = buildSwingReport(
    realTime(frames, slow),
    aspect,
    view,
    marks && {
      takeaway: marks.takeaway / slow,
      top: marks.top / slow,
      impact: marks.impact / slow,
    },
  );
  if (!out.ok) return out;
  const r = out.report;
  const video = (t: number | null) => (t === null ? null : t * slow);
  return {
    ok: true,
    report: {
      ...r,
      analyzedMs: r.analyzedMs * slow,
      phases: {
        addressTMs: r.phases.addressTMs * slow,
        takeawayTMs: r.phases.takeawayTMs * slow,
        topTMs: r.phases.topTMs * slow,
        impactTMs: r.phases.impactTMs * slow,
        followTMs: r.phases.followTMs * slow,
      },
      preImpactTMs: video(r.preImpactTMs),
      peakTMs: {
        spineChange: video(r.peakTMs.spineChange),
        headDrift: video(r.peakTMs.headDrift),
        hipSlide: video(r.peakTMs.hipSlide),
      },
    },
  };
}

/** The smallest factor at which the clip holds a swing with a believable
 * backswing and downswing; normal speed when none does. */
export function findSlow(
  frames: readonly TimedFrame[],
  aspect: number,
): number {
  for (const slow of SLOW_FACTORS) {
    const out = buildSwingReport(realTime(frames, slow), aspect, "dtl");
    if (!out.ok) continue;
    const { takeawayTMs, topTMs, impactTMs } = out.report.phases;
    if (
      believable((impactTMs - topTMs) * slow, slow) &&
      topTMs - takeawayTMs >= CLIP.minBackswingMs
    ) {
      return slow;
    }
  }
  return 1;
}

export type SwingStretch = { startMs: number; endMs: number; stepMs: number };

/** Where to read closely, from a quick pass over the whole clip. Every drop
 * of the hands steep enough to be the downswing is kept, so the close read
 * still chooses between them. Null when nothing looks like a swing. */
export function locateSwing(
  frames: readonly TimedFrame[],
  aspect: number,
): SwingStretch | null {
  const hands: { tMs: number; x: number; y: number }[] = [];
  const torsos: number[] = [];
  for (const f of frames) {
    const m = computeGolfFrameMetrics(f.frame, aspect);
    if (m.shoulderMid && m.hipMid) {
      torsos.push(
        Math.hypot(m.shoulderMid.x - m.hipMid.x, m.shoulderMid.y - m.hipMid.y),
      );
    }
    if (m.wristPos) hands.push({ tMs: f.tMs, ...m.wristPos });
  }
  const torso = torsos.sort((a, b) => a - b)[Math.floor(torsos.length / 2)];
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (!torso || !first || !last) return null;

  // Every time the hands reach a low, the steepest drop that led there. A jump
  // of the tracker or lowering the club after the finish drops less steeply.
  const need = CLIP.minRise * torso;
  const falls: { rate: number; hitMs: number; downMs: number }[] = [];
  hands.forEach((hit, i) => {
    const next = hands[i + 1];
    if (next && next.y > hit.y) return;
    let best: (typeof falls)[number] | null = null;
    for (let j = i - 1; j >= 0; j--) {
      const top = hands[j]!;
      const downMs = hit.tMs - top.tMs;
      if (downMs > CLIP.longestDownMs) break;
      const rate = (hit.y - top.y) / downMs;
      if (hit.y - top.y < need || (best && rate <= best.rate)) continue;
      // The hands had to come up from low down first.
      const rose = hands
        .slice(0, j)
        .some(
          (h) => top.tMs - h.tMs < CLIP.beforeMs * 2 && h.y - top.y >= need,
        );
      if (rose) best = { rate, hitMs: hit.tMs, downMs };
    }
    if (best) falls.push(best);
  });
  const steepest = Math.max(0, ...falls.map((f) => f.rate));
  if (steepest === 0) return null;

  let startMs = Infinity;
  let endMs = -Infinity;
  let swingSlow = 1;
  for (const f of falls) {
    if (f.rate < CLIP.rivalRate * steepest) continue;
    const slow = SLOW_FACTORS.find((k) => believable(f.downMs, k)) ?? 8;
    startMs = Math.min(startMs, f.hitMs - CLIP.beforeMs * slow);
    endMs = Math.max(endMs, f.hitMs + CLIP.afterMs * slow);
    if (f.rate === steepest) swingSlow = slow;
  }
  return {
    startMs: Math.max(first.tMs, startMs),
    endMs: Math.min(last.tMs, endMs),
    stepMs: CLIP.sampleMs * swingSlow,
  };
}

/** Shoulder width over torso length around the takeaway, on screen. */
export function shoulderRatio(
  frames: readonly TimedFrame[],
  aspect: number,
  takeawayMs: number,
  slow = 1,
): number | null {
  const ratios: number[] = [];
  for (const f of frames) {
    if (Math.abs(f.tMs - takeawayMs) > CLIP.viewWindowMs * slow) continue;
    const m = computeGolfFrameMetrics(f.frame, aspect);
    if (m.shoulderSpan === null || !m.shoulderMid || !m.hipMid) continue;
    const torso = Math.hypot(
      m.shoulderMid.x - m.hipMid.x,
      m.shoulderMid.y - m.hipMid.y,
    );
    if (torso > 0) ratios.push(m.shoulderSpan / torso);
  }
  return ratios.sort((a, b) => a - b)[Math.floor(ratios.length / 2)] ?? null;
}

/** Whether the clip clearly looks filmed from the other side. Only ever a
 * question for the golfer: in between, the two can't be told apart. */
export function looksLikeOtherView(
  ratio: number | null,
  view: SwingView,
): boolean {
  if (ratio === null) return false;
  return view === "dtl"
    ? ratio > CLIP.dtlMaxShoulders
    : ratio < CLIP.faceMinShoulders;
}
