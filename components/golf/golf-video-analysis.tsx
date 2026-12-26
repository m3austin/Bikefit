"use client";

import * as React from "react";

import { VideoDropzone } from "@/components/fit/video-dropzone";
import { CameraSetupDiagram } from "@/components/kernel/camera-setup";
import type { TimelineMarker } from "@/components/fit/video-controls";
import {
  VideoWorkspace,
  type AnalyzeOutcome,
  type PlayerControls,
} from "@/components/kernel/video-workspace";
import {
  GolfResultsSection,
  type SwingViewResult,
} from "@/components/golf/golf-results";
import { SwingMarkEditor } from "@/components/golf/swing-marks";
import { useSwingRecheck } from "@/components/golf/use-swing-recheck";
import type { TimedFrame } from "@/lib/kernel/tracking";
import {
  buildSwingReport,
  type MarkId,
  type SwingMarks,
  type SwingReport,
  type SwingView,
} from "@/lib/sports/golf/biomechanics";
import {
  checkSwing,
  completeMarks,
  placeMark,
} from "@/lib/sports/golf/swing-check";

/*
 * GolfFit swing video analysis: a down-the-line view and a face-on view,
 * either or both, composed on the kernel video workspace. The two views
 * cannot be told apart automatically, so each has its own labeled slot.
 * Videos never leave the device (kernel rule); object URLs are created and
 * revoked in event handlers only (StrictMode-safe, same as cycling).
 */

type Slot = { file: File; url: string };

function useVideoSlot() {
  const urlRef = React.useRef<string | null>(null);
  const [slot, setSlot] = React.useState<Slot | null>(null);

  const select = React.useCallback((file: File) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setSlot({ file, url });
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

/** One pass over a clip: the frames, and the marks the app found in them
 * (none when it could not find a swing). */
type Captured = {
  frames: TimedFrame[];
  aspect: number;
  found: SwingMarks | null;
};

/** Everything one camera view owns: its clip, the marks, and what follows
 * from them. The report is derived, so moving a mark recalculates it. */
function useSwingView(view: SwingView) {
  const { slot, select: selectSlot, clear: clearSlot } = useVideoSlot();
  const [cap, setCap] = React.useState<Captured | null>(null);
  const [placed, setPlaced] = React.useState<Partial<SwingMarks>>({});

  const reset = React.useCallback(() => {
    setCap(null);
    setPlaced({});
  }, []);
  const select = React.useCallback(
    (file: File) => {
      reset();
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
      const outcome = buildSwingReport(frames, aspect, view);
      if (!outcome.ok) {
        setCap(frames.length > 0 ? { frames, aspect, found: null } : null);
        return outcome;
      }
      const p = outcome.report.phases;
      setCap({
        frames,
        aspect,
        found: { takeaway: p.takeawayTMs, top: p.topTMs, impact: p.impactTMs },
      });
      return { ok: true };
    },
    [view],
  );

  const marks = React.useMemo(
    () => ({ ...cap?.found, ...placed }),
    [cap, placed],
  );
  const report = React.useMemo(() => {
    if (!cap) return null;
    const own = Object.keys(placed).length > 0 ? completeMarks(marks) : null;
    const outcome = buildSwingReport(
      cap.frames,
      cap.aspect,
      view,
      own ?? undefined,
    );
    return outcome.ok ? outcome.report : null;
  }, [cap, marks, placed, view]);

  const complete = report ? completeMarks(marks) : null;
  const recheck = useSwingRecheck(slot?.url, complete);
  const check =
    cap && complete && recheck.status === "done"
      ? checkSwing(complete, recheck.recheck, cap.aspect, view)
      : null;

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
          setMark,
        }
      : null;

  const workspace = {
    analyze,
    onReset: reset,
    markers: report ? markersFor(report) : undefined,
    renderControls: cap
      ? (player: PlayerControls) => (
          <SwingMarkEditor
            player={player}
            marks={marks}
            placed={placed}
            onChange={setPlaced}
          />
        )
      : undefined,
  };

  return { slot, select, clear, result, workspace };
}

const CAPTURE_HINT =
  "Good light and a steady phone give the sharpest read. Film at normal speed, at 60 frames a second if your phone offers it. Slow motion can throw off your tempo.";

const TIPS = [
  "One full swing per clip, with a second of stillness at address before you start. The stillness is how the analysis finds your setup.",
  "Tripod or a propped phone at about hand height; whole body and club in frame through the finish.",
  "Normal speed, not slow motion, and nobody else near you in the picture.",
  "Good, even light. Golf happens outside, which helps.",
];

export function GolfVideoAnalysis() {
  const dtl = useSwingView("dtl");
  const face = useSwingView("face");

  if (!dtl.slot && !face.slot) {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <p className="measurement text-sm font-medium uppercase tracking-wide text-accent">
            GolfFit
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Film one swing, side or face on
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
            Set your phone down, hit one shot, and the analysis reads your
            tempo, posture, and turn on this device. The video is never
            uploaded anywhere. Either view works; both together see the most.
          </p>
        </div>

        <VideoDropzone
          captureHint={CAPTURE_HINT}
          onSelect={dtl.select}
          prompt="Drag a down-the-line video here, or choose a file"
          chooseLabel="Choose video"
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <CameraSetupDiagram view="golf-dtl" />
          <CameraSetupDiagram view="golf-face" />
        </div>

        <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-5">
          <h2 className="text-sm font-medium text-ink">
            For a reading the app can trust
          </h2>
          <ul className="flex flex-col gap-2 text-sm leading-relaxed text-ink-muted">
            {TIPS.map((tip) => (
              <li key={tip} className="flex gap-2">
                <span className="text-accent" aria-hidden="true">
                  •
                </span>
                {tip}
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      <h1 className="sr-only">Swing video analysis</h1>

      {dtl.slot ? (
        <VideoWorkspace
          key={dtl.slot.url}
          videoUrl={dtl.slot.url}
          fileName={dtl.slot.file.name}
          label="Down the line"
          analyzeLabel="Analyze this swing"
          analyzeHelper="Plays the video once and reads your tempo, posture, and head movement, on this device."
          runningNoun="your swing"
          {...dtl.workspace}
          onChooseDifferent={dtl.clear}
        />
      ) : (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold text-ink">
              Down the line{" "}
              <span className="font-normal text-ink-muted">(optional)</span>
            </h2>
            <p className="text-sm text-ink-muted">
              Camera behind you, looking along the target line. Best view for
              posture and plane.
            </p>
          </div>
          <VideoDropzone
            captureHint={CAPTURE_HINT}
            compact
            onSelect={dtl.select}
            prompt="Drag a down-the-line video here, or choose a file"
            chooseLabel="Choose down-the-line video"
          />
        </section>
      )}

      <section className="flex flex-col gap-3 border-t border-line pt-8">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold text-ink">
            Face on{" "}
            <span className="font-normal text-ink-muted">(optional)</span>
          </h2>
          <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
            Camera directly in front of you, perpendicular to the target
            line. Best view for turn, sway, and head movement. Film the same
            kind of swing as the other view.
          </p>
        </div>
        {face.slot ? (
          <VideoWorkspace
            key={face.slot.url}
            videoUrl={face.slot.url}
            fileName={face.slot.file.name}
            label="Face on"
            changeLabel="Remove face-on video"
            analyzeLabel="Analyze this swing"
            analyzeHelper="Plays the video once and reads your turn, slide, and lead arm, on this device."
            runningNoun="your swing"
            {...face.workspace}
            onChooseDifferent={face.clear}
          />
        ) : (
          <VideoDropzone
            captureHint={CAPTURE_HINT}
            compact
            onSelect={face.select}
            prompt="Drag a face-on video here, or choose a file"
            chooseLabel="Choose face-on video"
          />
        )}
      </section>

      <GolfResultsSection dtl={dtl.result} face={face.result} />
    </div>
  );
}
