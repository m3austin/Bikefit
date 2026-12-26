"use client";

import * as React from "react";

import { ClubPathPanel } from "@/components/golf/club-path-panel";
import { SwingCompare } from "@/components/golf/swing-compare";
import {
  GolfTipEvidence,
  SwingReadings,
} from "@/components/golf/swing-readings";
import type { RecheckState } from "@/components/golf/use-swing-recheck";
import { DetailsDisclosure } from "@/components/kernel/details-disclosure";
import { ScoreDashboard } from "@/components/kernel/score-dashboard";
import { Button } from "@/components/ui/button";
import { formatDeg, formatRatio } from "@/lib/format";
import type { MetricInput } from "@/lib/kernel/dashboard";
import { poseAt, type KeyFrameSpec } from "@/lib/kernel/keyframes";
import { toneForVerdict } from "@/lib/kernel/scoring";
import type { TimedFrame } from "@/lib/kernel/tracking";
import type { MarkId, SwingReport } from "@/lib/sports/golf/biomechanics";
import { spineLine } from "@/lib/sports/golf/evidence";
import {
  canSaveSwing,
  followSwing,
  NO_SWING_ON_SCREEN,
  type SwingClips,
} from "@/lib/sports/golf/history";
import {
  evaluateGolfRules,
  extractMeasuredSwing,
  type GolfMetricVerdict,
} from "@/lib/sports/golf/rules";
import { trustedReport, type SwingCheck } from "@/lib/sports/golf/swing-check";

/** One analyzed view: the full report, and the second look at its marks. */
export type SwingViewResult = {
  report: SwingReport;
  /** Null until the second look finishes, or when it failed. */
  check: SwingCheck | null;
  recheckStatus: RecheckState["status"];
  frames: TimedFrame[];
  aspect: number;
  url: string;
  /** How many times slower than life the clip plays; 1 is normal speed. Every
   * time here is video time; divide a duration by this for real time. */
  slow: number;
  /** The clip looks filmed from the other side, and nobody has said it isn't. */
  otherView: boolean;
  /** The golfer says the view is right after all. */
  confirmView: () => void;
  /** Move one mark; ignored if it would put the three out of order. */
  setMark: (id: MarkId, tMs: number) => void;
};

/*
 * GolfFit results, on the shared score dashboard: an overall technique score,
 * per-category sub-scores, the key-frame stick-figure filmstrip, what is
 * looking good, and the one change to try. The swing-timeline table and the
 * 2D-proxy honesty note stay as dashboard children.
 */

const VERDICT_LABELS: Record<
  GolfMetricVerdict["id"],
  { label: string; hint: string }
> = {
  tempo: { label: "Tempo", hint: "Backswing time over downswing time" },
  spineChange: {
    label: "Spine angle change",
    hint: "Biggest change from address, down the line",
  },
  headDrift: {
    label: "Head drift",
    hint: "Biggest move from address, % of torso length",
  },
  shoulderTurn: {
    label: "Shoulder turn (proxy)",
    hint: "Apparent-width shrink at the top, face on",
  },
  hipTurn: {
    label: "Hip turn (proxy)",
    hint: "Apparent-width shrink at the top, face on",
  },
  hipSlide: {
    label: "Hip slide",
    hint: "Biggest lateral move, % of hip width",
  },
  leadArmAtTop: {
    label: "Lead arm at the top",
    hint: "Shoulder-elbow-wrist angle",
  },
};

function toMetrics(verdicts: GolfMetricVerdict[]): MetricInput[] {
  return verdicts.map((v) => ({
    key: v.id,
    label: VERDICT_LABELS[v.id].label,
    hint: VERDICT_LABELS[v.id].hint,
    value: v.value,
    target: v.target,
    verdict: v.verdict,
  }));
}

function PhaseSummary({
  report,
  title,
}: {
  report: SwingReport;
  title: string;
}) {
  const p = report.phases;
  const s = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
  const rows = [
    { label: "Setup", value: s(p.addressTMs) },
    { label: "Takeaway", value: s(p.takeawayTMs) },
    { label: "Top", value: s(p.topTMs) },
    {
      label: "Pre-impact",
      value: report.preImpactTMs === null ? "n/a" : s(report.preImpactTMs),
    },
    { label: "Impact", value: s(p.impactTMs) },
    { label: "Finish", value: s(p.followTMs) },
    {
      label: "Tempo",
      value:
        report.tempoRatio === null ? "n/a" : formatRatio(report.tempoRatio),
    },
  ];
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-sm font-medium text-ink">{title}</h4>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex flex-col gap-1 rounded-md border border-line bg-surface p-3"
          >
            <dt className="text-xs uppercase tracking-wide text-ink-muted">
              {row.label}
            </dt>
            <dd className="measurement text-sm font-medium text-ink">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The spine angle at setup, top, pre-impact and impact, each measured at
 * that moment, with the torso line traced. */
function buildGolfKeyFrames(
  report: SwingReport,
  frames: readonly TimedFrame[],
  spineTone: ReturnType<typeof toneForVerdict>,
): KeyFrameSpec[] {
  const p = report.phases;
  const moments = [
    {
      tMs: p.addressTMs,
      label: "Setup",
      caption:
        "Your starting posture, the angle everything else is measured against.",
      deg: report.spineAtAddressDeg,
    },
    {
      tMs: p.topTMs,
      label: "Top of backswing",
      caption: "Fully turned. Compare the torso angle with your setup.",
      deg: report.spineAtTopDeg,
    },
    {
      tMs: report.preImpactTMs,
      label: "Pre-impact",
      caption: "Hands most of the way down, just before the strike.",
      deg: report.spineAtPreImpactDeg,
    },
    {
      tMs: p.impactTMs,
      label: "Impact",
      caption: "Where the club meets the ball, and where posture pays off.",
      deg: report.spineAtImpactDeg,
    },
  ];
  const specs: KeyFrameSpec[] = [];
  for (const m of moments) {
    if (m.tMs === null) continue;
    const landmarks = poseAt(frames, m.tMs);
    if (!landmarks) continue;
    specs.push({
      tMs: m.tMs,
      label: m.label,
      caption: m.caption,
      landmarks,
      highlights:
        m.deg === null
          ? []
          : [
              {
                label: "Torso",
                valueText: formatDeg(m.deg),
                tone: spineTone,
                ...spineLine(landmarks),
              },
            ],
    });
  }
  return specs;
}

/** Whether anything but the timing of this clip is in doubt. */
function isRough(result: SwingViewResult): boolean {
  return (
    result.otherView ||
    (result.check?.issues ?? []).some((i) => i.affects !== "tempo")
  );
}

const VIEW_NAME = { dtl: "down the line", face: "face on" } as const;

/** Asks, never decides: from an angle in between, only the golfer knows. */
function OtherViewNote({
  view,
  onMove,
  onConfirm,
}: {
  view: "dtl" | "face";
  onMove: () => void;
  onConfirm: () => void;
}) {
  const here = VIEW_NAME[view];
  const there = VIEW_NAME[view === "dtl" ? "face" : "dtl"];
  return (
    <div
      role="group"
      aria-label="Check the camera view"
      className="flex flex-col gap-3 rounded-md border border-warn/50 bg-warn/10 p-4"
    >
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-ink">Was this filmed {there}?</p>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          It was read as {here}, but your shoulders look{" "}
          {view === "dtl" ? "too wide" : "too narrow"} for that. The wrong view
          gives numbers that look fine and mean nothing.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onMove}>
          Read it as {there}
        </Button>
        <Button type="button" variant="outline" onClick={onConfirm}>
          It is {here}
        </Button>
      </div>
    </div>
  );
}

const LINKS = [
  { href: "#tip", label: "Your tip" },
  { href: "#club-path", label: "Club path" },
  { href: "#compare", label: "Compare" },
  { href: "#scores", label: "Scores" },
];

function ResultLinks({ marksId }: { marksId: string }) {
  return (
    <nav aria-label="Jump to" className="flex flex-wrap gap-2">
      {[...LINKS, { href: `#${marksId}`, label: "Check the moments" }].map(
        (l) => (
          <a
            key={l.href}
            href={l.href}
            className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-4 text-sm text-ink hover:border-accent"
          >
            {l.label}
          </a>
        ),
      )}
    </nav>
  );
}

function ClipNotes({
  views,
}: {
  views: ReadonlyArray<{ name: string; result: SwingViewResult }>;
}) {
  const notes = views.flatMap(({ name, result }) => {
    if (result.recheckStatus === "failed") {
      return [
        `${name}: we couldn't take a second look at your three frames, so these numbers come from a single pass.`,
      ];
    }
    return (result.check?.issues ?? []).map((i) => `${name}: ${i.message}`);
  });
  if (notes.length === 0) return null;
  const onlyTempo = views.every(
    ({ result }) => result.recheckStatus !== "failed" && !isRough(result),
  );
  return (
    <div
      role="note"
      aria-label="Clip checks"
      className="flex flex-col gap-2 rounded-md border border-warn/50 bg-warn/10 p-4"
    >
      <p className="text-sm font-medium text-ink">
        {onlyTempo ? "About this clip" : "Treat these numbers as rough"}
      </p>
      <ul className="flex flex-col gap-1">
        {notes.map((n) => (
          <li key={n} className="text-sm leading-relaxed text-ink-muted">
            {n}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GolfResultsSection({
  dtl,
  face,
  clips,
  onOtherView,
}: {
  dtl: SwingViewResult | null;
  face: SwingViewResult | null;
  /** Every clip on the page, with or without a result yet. */
  clips: SwingClips;
  /** The golfer agrees this clip belongs to the other view. */
  onOtherView: (from: "dtl" | "face") => void;
}) {
  const [swing, setSwing] = React.useState(NO_SWING_ON_SCREEN);
  const withResult = [dtl && clips.dtl, face && clips.face].filter(
    (id): id is string => Boolean(id),
  );
  const current = followSwing(swing, clips, withResult);
  if (current !== swing) setSwing(current);
  // Key frames come from the down-the-line view when present (best for
  // posture), else the face-on view.
  const shown = dtl ?? face;
  // A phone may change speed partway through slow motion, so a slow clip has
  // no tempo to score.
  const scored = (v: SwingViewResult | null) =>
    v && v.slow > 1 ? { ...v.report, tempoRatio: null } : v?.report;
  const { verdicts } = evaluateGolfRules(
    extractMeasuredSwing(scored(dtl), scored(face)),
  );
  const spineTone = toneForVerdict(
    verdicts.find((v) => v.id === "spineChange")?.verdict ?? "in_range",
  );
  if (!shown) return null;
  const keyFrames = buildGolfKeyFrames(shown.report, shown.frames, spineTone);

  // Tips only ever rest on readings that passed the clip checks. The scores
  // still show everything, under the note that says what to distrust.
  const trusted = (v: SwingViewResult | null) =>
    v && !v.otherView ? trustedReport(v.report, v.check?.issues ?? []) : null;
  const tips = { dtl: trusted(dtl), face: trusted(face) };
  const { primary, secondary } = evaluateGolfRules(
    extractMeasuredSwing(tips.dtl, tips.face),
  );
  const checking = [dtl, face].some((v) => v?.recheckStatus === "running");
  const withheld = [dtl, face].some((v) => v && isRough(v));
  const tipNote = checking
    ? "Taking a second look at your three frames before suggesting anything."
    : withheld
      ? "No tip this time. The clip checks above found a problem, and a tip built on those frames could send you the wrong way. Refilm and we will take another look."
      : undefined;
  const tip = checking ? null : primary;

  const views = [
    ...(dtl
      ? [{ id: "dtl" as const, name: "Down the line", result: dtl }]
      : []),
    ...(face ? [{ id: "face" as const, name: "Face on", result: face }] : []),
  ];

  return (
    <ScoreDashboard
      title="Swing analysis"
      intro="Your swing, scored against sensible ranges. The key moments below are pulled from your video with the measured angles drawn on, so every number has a picture."
      metrics={toMetrics(verdicts)}
      primary={tip}
      secondary={checking ? [] : secondary}
      tipNote={tipNote}
      drillsBase="/golf/drills"
      rabbitHoleHref="/method#golf"
      // Nothing is saved while it is unclear which view this was.
      historySport={
        canSaveSwing(current, withResult) &&
        !views.some((v) => v.result.otherView)
          ? "golf"
          : undefined
      }
      historyVariant={
        dtl && face ? "swing-both" : dtl ? "swing-dtl" : "swing-face"
      }
      historyClip={current.name}
      // Until the second look is done, the numbers rest on a single pass.
      historyRough={views.some(
        (v) => isRough(v.result) || v.result.recheckStatus !== "done",
      )}
      tipFirst
      confidence={shown.report.confidence}
      banners={
        <>
          <ResultLinks marksId={dtl ? "marks" : "marks-face"} />
          {views.map(({ id, result }) =>
            result.otherView ? (
              <OtherViewNote
                key={id}
                view={id}
                onMove={() => onOtherView(id)}
                onConfirm={result.confirmView}
              />
            ) : null,
          )}
          <ClipNotes views={views} />
        </>
      }
      allClearNote="No change to make from these numbers. Go play, and let your strikes have the final say."
      keyFrames={keyFrames}
      videoUrl={shown.url}
      aspect={shown.aspect}
      afterTip={
        <>
          {tip ? (
            <GolfTipEvidence
              ruleId={tip.ruleId}
              dtl={tips.dtl ? dtl : null}
              face={tips.face ? face : null}
              tempoFromFace={tips.dtl?.tempoRatio === null}
            />
          ) : null}

          <div id="club-path" className="flex scroll-mt-32 flex-col gap-8">
            {views.map((v) => (
              <ClubPathPanel
                key={`${v.name}|${v.result.url}`}
                name={v.name}
                result={v.result}
              />
            ))}
          </div>

          <SwingReadings dtl={dtl} face={face} />

          <div id="compare" className="flex scroll-mt-32 flex-col gap-4">
            {views.map((v) => (
              <SwingCompare
                key={`${v.id}|${v.result.url}`}
                view={v.id}
                name={v.name}
                first={v.result}
              />
            ))}
          </div>
        </>
      }
    >
      <DetailsDisclosure label="See the swing timeline">
        {views.map((v) => (
          <PhaseSummary key={v.name} report={v.result.report} title={v.name} />
        ))}
      </DetailsDisclosure>

      <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
        Guidance from measurements, not a lesson or medical advice. Change one
        thing at a time, and if anything hurts, stop and see a coach or a
        physician.
      </p>
    </ScoreDashboard>
  );
}
