"use client";

import * as React from "react";

import type { TimelineMarker } from "@/components/fit/video-controls";
import { ClipSpeed } from "@/components/golf/clip-speed";
import type { SwingViewResult } from "@/components/golf/golf-results";
import { SwingMarkEditor } from "@/components/golf/swing-marks";
import { useSwingRecheck } from "@/components/golf/use-swing-recheck";
import type {
  AnalyzeOutcome,
  PlayerControls,
} from "@/components/kernel/video-workspace";
import type { TimedFrame } from "@/lib/kernel/tracking";
import type {
  MarkId,
  SwingMarks,
  SwingReport,
  SwingView,
} from "@/lib/sports/golf/biomechanics";
import {
  findSlow,
  locateSwing,
  looksLikeOtherView,
  readSwing,
  shoulderRatio,
} from "@/lib/sports/golf/clip";
import {
  checkSwing,
  completeMarks,
  placeMark,
} from "@/lib/sports/golf/swing-check";

type Slot = { file: File; url: string; id: string };

/** A clip keeps its id when it moves to the other view. */
const clipIds = new WeakMap<File, string>();

function clipId(file: File): string {
  const id = clipIds.get(file) ?? crypto.randomUUID();
  clipIds.set(file, id);
  return id;
}

function useVideoSlot() {
  const urlRef = React.useRef<string | null>(null);
  const [slot, setSlot] = React.useState<Slot | null>(null);

  const select = React.useCallback((file: File) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setSlot({ file, url, id: clipId(file) });
  }, []);

  const clear = React.useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setSlot(null);
  }, []);

  return { slot, select, clear };
}

function markersFor(report: SwingReport): TimelineMarker[] {
  const p = report.phases;
  const markers: TimelineMarker[] = [
    { tMs: p.addressTMs, label: "setup", tone: "muted" },
    { tMs: p.takeawayTMs, label: "takeaway", tone: "muted" },
    { tMs: p.topTMs, label: "top", tone: "accent" },
  ];
  if (report.preImpactTMs !== null) {
    markers.push({
      tMs: report.preImpactTMs,
      label: "pre-impact",
      tone: "muted",
    });
  }
  markers.push(
    { tMs: p.impactTMs, label: "impact", tone: "accent" },
    { tMs: p.followTMs, label: "finish", tone: "muted" },
  );
  return markers;
}

/** One pass over a clip, and how much slower than life it looks. */
export type Captured = { frames: TimedFrame[]; aspect: number; slow: number };

/** Everything one camera view owns: its clip, the marks, and what follows
 * from them. The report is derived, so moving a mark recalculates it. */
export function useSwingView(view: SwingView, marksId = "marks") {
  const { slot, select: selectSlot, clear: clearSlot } = useVideoSlot();
  const [cap, setCap] = React.useState<Captured | null>(null);
  const [placed, setPlaced] = React.useState<Partial<SwingMarks>>({});
  // The golfer's own say on the clip's speed and on which view it is.
  const [ownSlow, setOwnSlow] = React.useState<number | null>(null);
  const [viewConfirmed, setViewConfirmed] = React.useState(false);
  const [readNow, setReadNow] = React.useState(false);

  const reset = React.useCallback(() => {
    setCap(null);
    setPlaced({});
    setOwnSlow(null);
    setViewConfirmed(false);
  }, []);
  /** A picked clip waits, so it can be trimmed first. `now` reads it at once,
   * for a clip the golfer asked to have read as this view. */
  const select = React.useCallback(
    (file: File, now = false) => {
      reset();
      setReadNow(now);
      selectSlot(file);
    },
    [reset, selectSlot],
  );
  const clear = React.useCallback(() => {
    reset();
    clearSlot();
  }, [reset, clearSlot]);

  const analyze = React.useCallback(
    (frames: TimedFrame[], aspect: number): AnalyzeOutcome => {
      const slow = findSlow(frames, aspect);
      setCap(frames.length > 0 ? { frames, aspect, slow } : null);
      const outcome = readSwing(frames, aspect, view, undefined, slow);
      return outcome.ok ? { ok: true } : outcome;
    },
    [view],
  );

  const slow = ownSlow ?? cap?.slow ?? 1;
  const found = React.useMemo(() => {
    if (!cap) return null;
    const out = readSwing(cap.frames, cap.aspect, view, undefined, slow);
    return out.ok ? out.report : null;
  }, [cap, view, slow]);
  const marks = React.useMemo<Partial<SwingMarks>>(
    () => ({
      ...(found && {
        takeaway: found.phases.takeawayTMs,
        top: found.phases.topTMs,
        impact: found.phases.impactTMs,
      }),
      ...placed,
    }),
    [found, placed],
  );
  const report = React.useMemo(() => {
    const own = Object.keys(placed).length > 0 ? completeMarks(marks) : null;
    if (!cap || !own) return found;
    const out = readSwing(cap.frames, cap.aspect, view, own, slow);
    return out.ok ? out.report : null;
  }, [cap, found, marks, placed, view, slow]);

  const complete = report ? completeMarks(marks) : null;
  const recheck = useSwingRecheck(slot?.url, complete, slow);
  const check =
    cap && complete && recheck.status === "done"
      ? checkSwing(complete, recheck.recheck, cap.aspect, view, slow)
      : null;
  const otherView = React.useMemo(
    () =>
      cap !== null &&
      report !== null &&
      looksLikeOtherView(
        shoulderRatio(cap.frames, cap.aspect, report.phases.takeawayTMs, slow),
        view,
      ),
    [cap, report, slow, view],
  );

  const setMark = (id: MarkId, tMs: number) => {
    if (placeMark(marks, id, tMs).ok) setPlaced({ ...placed, [id]: tMs });
  };

  const result: SwingViewResult | null =
    report && cap && slot
      ? {
          report,
          check,
          recheckStatus: recheck.status,
          frames: cap.frames,
          aspect: cap.aspect,
          url: slot.url,
          slow,
          otherView: otherView && !viewConfirmed,
          confirmView: () => setViewConfirmed(true),
          setMark,
        }
      : null;

  const workspace = {
    analyze,
    locate: locateSwing,
    autoStart: readNow,
    onReset: reset,
    markers: report ? markersFor(report) : undefined,
    renderControls: cap
      ? (player: PlayerControls) => (
          <>
            <SwingMarkEditor
              id={marksId}
              player={player}
              marks={marks}
              placed={placed}
              readFromMs={cap.frames[0]?.tMs ?? 0}
              readToMs={cap.frames[cap.frames.length - 1]?.tMs ?? 0}
              hasResults={report !== null}
              onChange={setPlaced}
            />
            <ClipSpeed slow={slow} onChange={setOwnSlow} />
          </>
        )
      : undefined,
  };

  return { slot, select, clear, cap, result, workspace };
}
