/*
 * Comparing two swings: where each clip should sit at one shared moment, and
 * the numbers side by side. Nothing here is scored.
 */

import { formatByUnit, formatRatio } from "@/lib/format";
import type {
  SwingMarks,
  SwingReport,
  SwingView,
} from "@/lib/sports/golf/biomechanics";
import {
  computeGolfVerdicts,
  extractMeasuredSwing,
  type GolfTargetId,
} from "@/lib/sports/golf/rules";

export const COMPARE = {
  // PLACEHOLDER: real time shown before takeaway.
  leadInS: 0.5,
  // PLACEHOLDER: real time shown after impact.
  followS: 0.8,
  // PLACEHOLDER: playback speed, as a share of real speed.
  rate: 0.25,
  // PLACEHOLDER: one step of the step buttons, in real time.
  stepS: 1 / 60,
} as const;

/**
 * The video time (ms) of a shared moment. Phase 0 is takeaway, 1 the top, 2
 * impact, straight lines between. Outside 0..2 the excess counts real seconds,
 * so both clips run at the same real speed there.
 */
export function swingTime(
  marks: SwingMarks,
  phase: number,
  slow: number,
  clipEndMs: number,
): number {
  const { takeaway, top, impact } = marks;
  let t: number;
  if (phase < 0) {
    t = takeaway + Math.max(phase, -COMPARE.leadInS) * 1000 * slow;
  } else if (phase <= 1) {
    t = takeaway + phase * (top - takeaway);
  } else if (phase <= 2) {
    t = top + (phase - 1) * (impact - top);
  } else {
    t = impact + Math.min(phase - 2, COMPARE.followS) * 1000 * slow;
  }
  return Math.min(Math.max(t, 0), clipEndMs);
}

/** The shared timeline, in the first swing's real seconds from its takeaway. */
export function timeline(marks: SwingMarks, slow: number, clipEndMs: number) {
  const top = (marks.top - marks.takeaway) / slow / 1000;
  const impact = (marks.impact - marks.takeaway) / slow / 1000;
  const before = Math.min(COMPARE.leadInS, marks.takeaway / slow / 1000);
  const after = Math.min(
    COMPARE.followS,
    Math.max(0, (clipEndMs - marks.impact) / slow / 1000),
  );
  return { start: -before, top, impact, end: impact + after };
}

/** The phase at a position on that timeline. */
export function phaseAt(
  { top, impact }: { top: number; impact: number },
  pos: number,
): number {
  if (pos < 0) return pos;
  if (pos <= top) return pos / top;
  if (pos <= impact) return 1 + (pos - top) / (impact - top);
  return 2 + (pos - impact);
}

// The labels golf-results.tsx and swing-readings.tsx use for the same numbers.
const LABELS: Record<GolfTargetId, string> = {
  tempo: "Tempo",
  spineChange: "Spine angle change",
  headDrift: "Head drift",
  shoulderTurn: "Shoulder turn (proxy)",
  hipTurn: "Hip turn (proxy)",
  hipSlide: "Hip slide",
  leadArmAtTop: "Lead arm at the top",
};

export type CompareSwing = {
  report: SwingReport;
  slow: number;
};

export type CompareRow = {
  label: string;
  first: string;
  second: string;
  difference: string;
};

const NONE = "-";

function row(
  label: string,
  first: number | null,
  second: number | null,
  format: (v: number) => string,
  formatGap = format,
): CompareRow {
  let difference = NONE;
  if (first !== null && second !== null) {
    const gap = first - second;
    const size = formatGap(Math.abs(gap));
    const sign = size === formatGap(0) ? "" : gap > 0 ? "+" : "-";
    difference = `${sign}${size}`;
  }
  return {
    label,
    first: first === null ? NONE : format(first),
    second: second === null ? NONE : format(second),
    difference,
  };
}

const seconds = (v: number) => `${v.toFixed(2)} s`;

export function compareRows(
  view: SwingView,
  first: CompareSwing,
  second: CompareSwing,
): CompareRow[] {
  const read = ({ report, slow }: CompareSwing) => {
    const { takeawayTMs, topTMs, impactTMs } = report.phases;
    const measured = computeGolfVerdicts(
      view === "dtl"
        ? extractMeasuredSwing(report, null)
        : extractMeasuredSwing(null, report),
    );
    return {
      back: (topTMs - takeawayTMs) / slow / 1000,
      down: (impactTMs - topTMs) / slow / 1000,
      atTop: report.timeAtTopMs === null ? null : report.timeAtTopMs / 1000,
      values: new Map(measured.map((m) => [m.id, m])),
    };
  };
  const a = read(first);
  const b = read(second);
  // A phone may change speed partway through slow motion, so no tempo then.
  const slowed = first.slow > 1 || second.slow > 1;
  const tempo = (s: CompareSwing) => (slowed ? null : s.report.tempoRatio);

  const rows = [
    row("Backswing", a.back, b.back, seconds),
    row("Downswing", a.down, b.down, seconds),
    row("Tempo", tempo(first), tempo(second), formatRatio, (v) => v.toFixed(1)),
    row("Time at the top", a.atTop, b.atTop, seconds),
  ];
  for (const id of Object.keys(LABELS) as GolfTargetId[]) {
    if (id === "tempo") continue;
    const x = a.values.get(id);
    const y = b.values.get(id);
    const unit = (x ?? y)?.target.unit;
    if (!unit) continue;
    rows.push(
      row(LABELS[id], x?.value ?? null, y?.value ?? null, (v) =>
        formatByUnit(v, unit),
      ),
    );
  }
  return rows;
}
