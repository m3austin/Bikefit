"use client";

import * as React from "react";

import type { SwingViewResult } from "@/components/golf/golf-results";
import { Cite } from "@/components/kernel/cite";
import { KeyFrameFilmstrip } from "@/components/kernel/key-frame-filmstrip";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDeg, formatPct } from "@/lib/format";
import { evidenceFrames, TIP_EVIDENCE } from "@/lib/sports/golf/evidence";
import type { HipShift, HipsToBall } from "@/lib/sports/golf/swing-check";

/*
 * The parts of a GolfFit result that are shown but not scored: the frames and
 * source behind the tip, and the readings we have no sourced range for.
 */

export function GolfTipEvidence({
  ruleId,
  dtl,
  face,
  tempoFromFace,
}: {
  ruleId: string;
  /** Only the views whose readings the tip was allowed to use. */
  dtl: SwingViewResult | null;
  face: SwingViewResult | null;
  /** The down-the-line tempo was not trusted, so face on supplied it. */
  tempoFromFace: boolean;
}) {
  const evidence = TIP_EVIDENCE[ruleId];
  const preferFace =
    evidence?.view === "face" ||
    (tempoFromFace && ruleId.startsWith("tempo-"));
  const source = preferFace ? face : (dtl ?? face);
  const report = source?.report;
  const poses = source?.frames;
  const frames = React.useMemo(
    () =>
      evidence && report && poses
        ? evidenceFrames(evidence, report, poses, "watch")
        : [],
    [evidence, report, poses],
  );
  if (!evidence || !source) return null;

  return (
    <div className="flex flex-col gap-4">
      <KeyFrameFilmstrip
        videoUrl={source.url}
        frames={frames}
        aspect={source.aspect}
        title="The two frames behind that tip"
        intro="Check that the line sits on your body. If it doesn't, move the mark or refilm before you change anything."
      />
      <dl className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 text-sm leading-relaxed">
        <div className="flex flex-col gap-1">
          <dt className="font-medium text-ink">On your next swing</dt>
          <dd className="max-w-prose text-ink-muted">{evidence.nextCheck}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="font-medium text-ink">Where the idea comes from</dt>
          <dd className="flex flex-wrap items-center gap-2 text-ink-muted">
            {evidence.sources.length > 0
              ? evidence.sources.map((id) => <Cite key={id} id={id} />)
              : "No outside source for this one yet. It is our own starting idea."}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Reading({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
      <h4 className="text-sm font-medium text-ink">{label}</h4>
      <p className="measurement text-xl font-semibold text-ink">{value}</p>
      <div className="flex flex-col gap-2 text-xs leading-relaxed text-ink-muted">
        {children}
      </div>
    </div>
  );
}

function HipShiftReading({ shift }: { shift: HipShift }) {
  const [target, setTarget] = React.useState("");
  const labelId = React.useId();
  if (shift.direction === "none") {
    return (
      <Reading label="Hip shift to the top" value="Almost none">
        <p>Your hips stayed over the same spot, as the camera sees it.</p>
      </Reading>
    );
  }
  const relative =
    target === ""
      ? null
      : target === shift.direction
        ? "toward the target"
        : "away from the target";
  return (
    <Reading label="Hip shift to the top" value={formatPct(shift.pct)}>
      <p>
        Of your stance width, to the {shift.direction} of the picture
        {relative ? (
          <>
            , which is <span className="text-ink">{relative}</span>
          </>
        ) : null}
        . Movement on screen, not weight or pressure.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span id={labelId}>Target is on the</span>
        <ToggleGroup
          type="single"
          value={target}
          onValueChange={setTarget}
          aria-labelledby={labelId}
        >
          <ToggleGroupItem value="left" className="min-h-11">
            Left
          </ToggleGroupItem>
          <ToggleGroupItem value="right" className="min-h-11">
            Right
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </Reading>
  );
}

const HIPS_TO_BALL: Record<HipsToBall["direction"], string> = {
  none: "Your hips stayed about as far from the ball as they started.",
  toward:
    "Of your height, toward the ball. Coaches call a large move this way early extension.",
  away: "Of your height, away from the ball.",
};

function HipsToBallReading({ hips }: { hips: HipsToBall }) {
  return (
    <Reading
      label="Hips toward the ball, takeaway to impact"
      value={hips.direction === "none" ? "Almost none" : formatPct(hips.pct)}
    >
      <p>
        {HIPS_TO_BALL[hips.direction]} Measured over your feet, on screen.
        Compare it with a swing you struck well, filmed from the same spot.
      </p>
      <p>
        <Cite id="martin-2026" />
      </p>
    </Reading>
  );
}

export function SwingReadings({
  dtl,
  face,
}: {
  dtl: SwingViewResult | null;
  face: SwingViewResult | null;
}) {
  // A view whose timing failed the clip checks never answers for a clean one.
  const timing = (v: SwingViewResult | null) =>
    v && !v.check?.issues.some((i) => i.affects !== "posture")
      ? v.report.timeAtTopMs
      : null;
  const timeAtTopMs =
    timing(dtl) ??
    timing(face) ??
    (dtl ?? face)?.report.timeAtTopMs ??
    null;
  const posture = dtl?.check;
  const change = posture?.tiltChangeDeg ?? null;
  const hipShift = face?.check?.hipShift ?? null;
  const hipsToBall = posture?.hipsToBall ?? null;
  const checking = [dtl, face].some((v) => v?.recheckStatus === "running");

  if (
    timeAtTopMs === null &&
    change === null &&
    !hipShift &&
    !hipsToBall &&
    !checking
  ) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg font-semibold text-ink">Worth knowing</h3>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          These have no score, because we have no sourced range to hold them
          to. Compare them with a swing you struck well.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {timeAtTopMs !== null ? (
          <Reading
            label="Time at the top"
            value={`${(timeAtTopMs / 1000).toFixed(2)} s`}
          >
            <p>
              How long your hands stay close to their top position. The club
              can still be moving while your hands wait.
            </p>
          </Reading>
        ) : null}
        {change !== null &&
        posture?.tiltAtTakeawayDeg != null &&
        posture.tiltNearImpactDeg != null ? (
          <Reading
            label="Torso tilt, takeaway to impact"
            value={`${formatDeg(posture.tiltAtTakeawayDeg)} to ${formatDeg(posture.tiltNearImpactDeg)}`}
          >
            <p>
              {Math.abs(change) < 1 ? (
                "Less than a degree of change near impact."
              ) : (
                <>
                  <span className="measurement text-ink">
                    {formatDeg(Math.abs(change))}
                  </span>{" "}
                  {change < 0 ? "more upright" : "more bent over"} near impact.
                </>
              )}{" "}
              Read again from the frames around each mark, so it can differ a
              little from the angles above.
            </p>
          </Reading>
        ) : null}
        {hipsToBall ? <HipsToBallReading hips={hipsToBall} /> : null}
        {hipShift ? <HipShiftReading shift={hipShift} /> : null}
      </div>
      {checking ? (
        <p role="status" className="text-sm text-ink-muted">
          Taking a second look at your three frames...
        </p>
      ) : null}
    </div>
  );
}
