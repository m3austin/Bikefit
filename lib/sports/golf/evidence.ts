/*
 * What stands behind each GolfFit tip: the two frames that show it, a source
 * when a real one exists, and what to look at on the next swing. A rule with
 * no outside source says so; it never borrows a citation it has not earned.
 * Pure; the rules themselves and their targets live in rules.ts.
 */

import { formatDeg, formatPct } from "@/lib/format";
import type { AngleHighlight, KeyFrameSpec } from "@/lib/kernel/keyframes";
import { poseAt } from "@/lib/kernel/keyframes";
import type { ScoreTone } from "@/lib/kernel/scoring";
import type { TimedFrame } from "@/lib/kernel/tracking";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";
import type { ReferenceId } from "@/lib/references";
import type { SwingReport } from "@/lib/sports/golf/biomechanics";

type Moment = { tMs: number | null; label: string; value: string };

export type TipEvidence = {
  /** Which clip the reading came from; "either" prefers down the line. */
  view: "dtl" | "face" | "either";
  lineLabel: string;
  line: (frame: PoseFrame) => Pick<AngleHighlight, "points" | "path">;
  moments: (r: SwingReport) => [Moment, Moment];
  sources: readonly ReferenceId[];
  nextCheck: string;
};

const mid = (frame: PoseFrame, a: number, b: number) => ({
  x: ((frame[a]?.x ?? 0) + (frame[b]?.x ?? 0)) / 2,
  y: ((frame[a]?.y ?? 0) + (frame[b]?.y ?? 0)) / 2,
});

/** The torso line as measured: shoulder midpoint to hip midpoint. */
export function spineLine(frame: PoseFrame): Pick<AngleHighlight, "points" | "path"> {
  return {
    points: [],
    path: [
      mid(frame, LANDMARK.LEFT_SHOULDER, LANDMARK.RIGHT_SHOULDER),
      mid(frame, LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP),
    ],
  };
}

const deg = (v: number | null) => (v === null ? "n/a" : formatDeg(v));
const pct = (v: number | null) => (v === null ? "n/a" : formatPct(v));
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

const tempo: Omit<TipEvidence, "nextCheck"> = {
  view: "either",
  lineLabel: "Hands",
  line: () => ({ points: [LANDMARK.LEFT_WRIST, LANDMARK.RIGHT_WRIST] }),
  moments: ({ phases: p }) => [
    { tMs: p.topTMs, label: "Top", value: `${secs(p.topTMs - p.takeawayTMs)} back` },
    {
      tMs: p.impactTMs,
      label: "Impact",
      value: `${secs(p.impactTMs - p.topTMs)} down`,
    },
  ],
  sources: ["grober-cholewicki-2006"],
};

export const TIP_EVIDENCE: Record<string, TipEvidence> = {
  "spine-angle-loss": {
    view: "dtl",
    lineLabel: "Torso",
    line: spineLine,
    moments: (r) => [
      {
        tMs: r.phases.addressTMs,
        label: "Setup",
        value: deg(r.spineAtAddressDeg),
      },
      {
        tMs: r.peakTMs.spineChange,
        label: "Biggest change",
        value: `${deg(r.spineChangeDeg)} off`,
      },
    ],
    sources: ["tpi-loss-of-posture"],
    nextCheck:
      "First check that the torso line sits on your body in both frames. Then film three slow half swings from the same spot and see whether the change keeps showing up.",
  },
  "head-drift": {
    view: "either",
    lineLabel: "Head",
    line: (frame) => ({
      points: [],
      path: [
        mid(frame, LANDMARK.LEFT_SHOULDER, LANDMARK.RIGHT_SHOULDER),
        { x: frame[LANDMARK.NOSE]?.x ?? 0, y: frame[LANDMARK.NOSE]?.y ?? 0 },
      ],
    }),
    moments: (r) => [
      { tMs: r.phases.addressTMs, label: "Setup", value: "start" },
      {
        tMs: r.peakTMs.headDrift,
        label: "Furthest",
        value: `${pct(r.headDriftPct)} moved`,
      },
    ],
    sources: [],
    nextCheck:
      "Pick a spot behind your head in the first frame. On your next swing, from the same camera position, see how far you leave it.",
  },
  "tempo-quick": {
    ...tempo,
    nextCheck:
      "Check the top mark first, since a few frames there move this ratio a lot. Then film two more swings and see whether the ratio repeats.",
  },
  "tempo-slow": {
    ...tempo,
    nextCheck:
      "Check the takeaway mark first; a waggle can make the backswing look long. Then compare with a swing you struck well.",
  },
  "hip-slide": {
    view: "face",
    lineLabel: "Hips",
    line: () => ({ points: [LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP] }),
    moments: (r) => [
      { tMs: r.phases.addressTMs, label: "Setup", value: "start" },
      {
        tMs: r.peakTMs.hipSlide,
        label: "Furthest",
        value: `${pct(r.hipSlidePct)} moved`,
      },
    ],
    sources: ["tpi-sway", "tpi-slide"],
    nextCheck:
      "Film face on from the same spot and compare where your hips finish against your lead foot. This is movement on screen, not weight or pressure.",
  },
  "shoulder-turn-short": {
    view: "face",
    lineLabel: "Shoulders",
    line: () => ({ points: [LANDMARK.LEFT_SHOULDER, LANDMARK.RIGHT_SHOULDER] }),
    moments: (r) => [
      { tMs: r.phases.addressTMs, label: "Setup", value: "start" },
      {
        tMs: r.phases.topTMs,
        label: "Top",
        value: `${pct(r.shoulderTurnPct)} narrower`,
      },
    ],
    sources: [],
    nextCheck:
      "Check the camera is square to you. An angled camera changes how wide your shoulders look, and this reading is built on that width.",
  },
  "lead-arm-bent": {
    view: "face",
    lineLabel: "Lead arm",
    line: (frame) => ({ points: straighterArm(frame) }),
    moments: (r) => [
      { tMs: r.phases.addressTMs, label: "Setup", value: "start" },
      { tMs: r.phases.topTMs, label: "Top", value: deg(r.leadArmAtTopDeg) },
    ],
    sources: [],
    nextCheck:
      "See whether the arm line follows your real elbow at the top. Loose sleeves often fool this one.",
  },
};

/** The straighter arm is the lead arm at the top (same rule as the report). */
function straighterArm(frame: PoseFrame): number[] {
  const left = [LANDMARK.LEFT_SHOULDER, LANDMARK.LEFT_ELBOW, LANDMARK.LEFT_WRIST];
  const right = [
    LANDMARK.RIGHT_SHOULDER,
    LANDMARK.RIGHT_ELBOW,
    LANDMARK.RIGHT_WRIST,
  ];
  const reach = ([s = 0, e = 0, w = 0]: number[]) => {
    const [a, b, c] = [frame[s], frame[e], frame[w]];
    if (!a || !b || !c) return 0;
    const along = Math.hypot(a.x - b.x, a.y - b.y) + Math.hypot(b.x - c.x, b.y - c.y);
    return along > 0 ? Math.hypot(a.x - c.x, a.y - c.y) / along : 0;
  };
  return reach(left) >= reach(right) ? left : right;
}

/** The two frames behind a tip, with the measured line drawn on each. */
export function evidenceFrames(
  evidence: TipEvidence,
  report: SwingReport,
  frames: readonly TimedFrame[],
  tone: ScoreTone,
): KeyFrameSpec[] {
  const out: KeyFrameSpec[] = [];
  for (const m of evidence.moments(report)) {
    const landmarks = m.tMs === null ? null : poseAt(frames, m.tMs);
    if (m.tMs === null || !landmarks || landmarks.length === 0) continue;
    out.push({
      tMs: m.tMs,
      label: m.label,
      landmarks,
      highlights: [
        {
          label: evidence.lineLabel,
          valueText: m.value,
          tone,
          ...evidence.line(landmarks),
        },
      ],
    });
  }
  return out;
}
