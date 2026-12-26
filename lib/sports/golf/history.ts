/*
 * Pure logic for the swing history page: view names, the typed-in launch
 * monitor fields, and the series behind each trend line.
 */

import type { LaunchData, SavedAnalysis } from "@/lib/db";
import { formatByUnit } from "@/lib/format";

const VIEW_LABELS: Record<string, string> = {
  "swing-dtl": "Down the line",
  "swing-face": "Face on",
  "swing-both": "Down the line and face on",
};

export function viewLabel(variant: string): string {
  return VIEW_LABELS[variant] ?? "Swing";
}

export const LAUNCH_FIELDS: ReadonlyArray<{
  key: keyof LaunchData;
  label: string;
  unit: string;
  /** Can be negative, so it needs a keyboard with a minus sign. */
  signed?: boolean;
}> = [
  { key: "clubSpeedMph", label: "Club speed", unit: "mph" },
  { key: "ballSpeedMph", label: "Ball speed", unit: "mph" },
  { key: "carryYd", label: "Carry", unit: "yd" },
  { key: "spinRpm", label: "Spin", unit: "rpm" },
  { key: "clubPathDeg", label: "Club path", unit: "degrees", signed: true },
  { key: "faceAngleDeg", label: "Face angle", unit: "degrees", signed: true },
  { key: "attackDeg", label: "Attack angle", unit: "degrees", signed: true },
];

/** Typed text to a number: undefined when empty (clears the value), null when
 * it is not a number. Accepts a decimal comma and grouped thousands. */
export function parseTyped(text: string): number | null | undefined {
  let t = text.trim().replace("\u2212", "-");
  if (t === "") return undefined;
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replaceAll(",", "");
  else t = t.replace(",", ".");
  return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : null;
}

/** Ball speed over club speed, or null when either is missing. */
export function smashFactor(launch: LaunchData | undefined): number | null {
  const { ballSpeedMph: ball, clubSpeedMph: club } = launch ?? {};
  return ball !== undefined && club ? ball / club : null;
}

export type Trend = {
  key: string;
  label: string;
  /** Oldest first, at least two. */
  values: number[];
  format: (value: number) => string;
};

const metricSet = (row: SavedAnalysis) =>
  row.metrics
    .map((m) => m.key)
    .sort()
    .join();

/** Each number followed over time, per view, leaving out rough reads. The
 * score is followed only over runs that measured the same things as the newest
 * one. Takes rows newest first, as listAnalyses returns them. */
export function swingTrends(
  rows: readonly SavedAnalysis[],
): Array<{ variant: string; trends: Trend[] }> {
  const byView = new Map<string, Map<string, Trend>>();
  // The newest set per view: what an earlier score must match to be comparable.
  const newestSet = new Map<string, string>();
  for (const row of rows) {
    if (!row.rough && !newestSet.has(row.variant)) {
      newestSet.set(row.variant, metricSet(row));
    }
  }
  for (const row of [...rows].reverse()) {
    if (row.rough) continue;
    const series = byView.get(row.variant) ?? new Map<string, Trend>();
    byView.set(row.variant, series);
    const add = (
      key: string,
      label: string,
      value: number | null | undefined,
      format: Trend["format"],
    ) => {
      if (value === null || value === undefined) return;
      const trend = series.get(key) ?? { key, label, values: [], format };
      trend.values.push(value);
      series.set(key, trend);
    };
    if (metricSet(row) === newestSet.get(row.variant)) {
      add("overall", "Score", row.overall, (v) => v.toFixed(1));
    }
    for (const m of row.metrics) {
      add(m.key, m.label, m.value, (v) => formatByUnit(v, m.target.unit));
    }
    for (const f of LAUNCH_FIELDS) {
      add(f.key, f.label, row.launch?.[f.key], (v) => `${v} ${f.unit}`);
    }
  }
  return [...byView]
    .map(([variant, series]) => ({
      variant,
      trends: [...series.values()].filter((t) => t.values.length > 1),
    }))
    .filter((v) => v.trends.length > 0);
}

/** Clip ids by camera view. */
export type SwingClips = { dtl?: string; face?: string };

export type SwingOnScreen = {
  /** Names the saved record. */
  name?: string;
  clips: SwingClips;
  /** The clip left over from the swing before, until it is replaced too. */
  carried?: string;
  /** Clips that have given a result, so the record may hold their numbers. */
  read: string[];
};

export const NO_SWING_ON_SCREEN: SwingOnScreen = { clips: {}, read: [] };

const ids = ({ dtl, face }: SwingClips) =>
  [dtl, face].filter((id) => id !== undefined);

/**
 * Follows the clips on screen. Adding the other view, or moving a clip to the
 * right one, stays the same swing. Replacing a clip starts a new swing, and
 * replacing the one left over completes it. Returns `swing` itself when nothing
 * changed.
 */
export function followSwing(
  swing: SwingOnScreen,
  clips: SwingClips,
  withResult: readonly string[],
): SwingOnScreen {
  const held = ids(swing.clips);
  const shown = ids(clips);
  const fresh = shown.filter((id) => !held.includes(id));
  let next = swing;
  if (held.length > 0 && held.every((id) => shown.includes(id))) {
    if (clips.dtl !== swing.clips.dtl || clips.face !== swing.clips.face) {
      next = { ...swing, clips };
    }
  } else if (fresh.length > 0) {
    const stays = shown.find((id) => held.includes(id));
    next =
      swing.carried && stays && stays !== swing.carried
        ? {
            name: swing.name,
            clips,
            read: swing.read.filter((id) => id !== swing.carried),
          }
        : {
            name: fresh[0],
            clips,
            carried: stays,
            read: stays ? [stays] : [],
          };
  }
  const added = ids(next.clips).filter(
    (id) => withResult.includes(id) && !next.read.includes(id),
  );
  return added.length > 0 ? { ...next, read: [...next.read, ...added] } : next;
}

/** Whether the results on screen may be saved as this swing: never with fewer
 * views than its record may already hold, nor from a left over clip alone. */
export function canSaveSwing(
  swing: SwingOnScreen,
  withResult: readonly string[],
): boolean {
  return (
    swing.read.every((id) => withResult.includes(id)) &&
    withResult.some((id) => id !== swing.carried)
  );
}
