"use client";

import { ClubPathPanel } from "@/components/golf/club-path-panel";
import { GolfTipEvidence, SwingReadings } from "@/components/golf/swing-readings";
import type { RecheckState } from "@/components/golf/use-swing-recheck";
import { DetailsDisclosure } from "@/components/kernel/details-disclosure";
import { ScoreDashboard } from "@/components/kernel/score-dashboard";
import { formatDeg, formatRatio } from "@/lib/format";
import type { MetricInput } from "@/lib/kernel/dashboard";
import { poseAt, type KeyFrameSpec } from "@/lib/kernel/keyframes";
import { toneForVerdict } from "@/lib/kernel/scoring";
import type { TimedFrame } from "@/lib/kernel/tracking";
import type { MarkId, SwingReport } from "@/lib/sports/golf/biomechanics";
import { spineLine } from "@/lib/sports/golf/evidence";
import {
  evaluateGolfRules,
  extractMeasuredSwing,
  type GolfMetricVerdict,
} from "@/lib/sports/golf/rules";
import {
  trustedReport,
  type SwingCheck,
} from "@/lib/sports/golf/swing-check";

/** One analyzed view: the full report, and the second look at its marks. */
export type SwingViewResult = {
  report: SwingReport;
  /** Null until the second look finishes, or when it failed. */
  check: SwingCheck | null;
  recheckStatus: RecheckState["status"];
  frames: TimedFrame[];
  aspect: number;
  url: string;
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

function PhaseSummary({ report, title }: { report: SwingReport; title: string }) {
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
      value: report.tempoRatio === null ? "n/a" : formatRatio(report.tempoRatio),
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
      caption: "Your starting posture, the angle everything else is measured against.",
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
  return (
    <div
      role="note"
      aria-label="Clip checks"
      className="flex flex-col gap-2 rounded-md border border-warn/50 bg-warn/10 p-4"
    >
      <p className="text-sm font-medium text-ink">
        Treat these numbers as rough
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
}: {
  dtl: SwingViewResult | null;
  face: SwingViewResult | null;
}) {
  // Key frames come from the down-the-line view when present (best for
  // posture), else the face-on view.
  const shown = dtl ?? face;
  const { verdicts } = evaluateGolfRules(
    extractMeasuredSwing(dtl?.report, face?.report),
  );
  const spineTone = toneForVerdict(
    verdicts.find((v) => v.id === "spineChange")?.verdict ?? "in_range",
  );
  if (!shown) return null;
  const keyFrames = buildGolfKeyFrames(shown.report, shown.frames, spineTone);

  // Tips only ever rest on readings that passed the clip checks. The scores
  // still show everything, under the note that says what to distrust.
  const trusted = (v: SwingViewResult | null) =>
    v ? trustedReport(v.report, v.check?.issues ?? []) : null;
  const tips = { dtl: trusted(dtl), face: trusted(face) };
  const { primary, secondary } = evaluateGolfRules(
    extractMeasuredSwing(tips.dtl, tips.face),
  );
  const checking = [dtl, face].some((v) => v?.recheckStatus === "running");
  const withheld = [dtl, face].some((v) => (v?.check?.issues.length ?? 0) > 0);
  const tipNote = checking
    ? "Taking a second look at your three frames before suggesting anything."
    : withheld
      ? "No tip this time. The clip checks above found a problem, and a tip built on those frames could send you the wrong way. Refilm and we will take another look."
      : undefined;
  const tip = checking ? null : primary;

  const views = [
    ...(dtl ? [{ name: "Down the line", result: dtl }] : []),
    ...(face ? [{ name: "Face on", result: face }] : []),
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
      historySport="golf"
      historyVariant="swing"
      historyClip={shown.url}
      confidence={shown.report.confidence}
      banners={<ClipNotes views={views} />}
      allClearNote="No change to make from these numbers. Go play, and let your strikes have the final say."
      keyFrames={keyFrames}
      videoUrl={shown.url}
      aspect={shown.aspect}
    >
      {tip ? (
        <GolfTipEvidence
          ruleId={tip.ruleId}
          dtl={tips.dtl ? dtl : null}
          face={tips.face ? face : null}
          tempoFromFace={tips.dtl?.tempoRatio === null}
        />
      ) : null}

      <SwingReadings dtl={dtl} face={face} />

      {views.map((v) => (
        <ClubPathPanel
          key={`${v.name}|${v.result.url}`}
          name={v.name}
          result={v.result}
        />
      ))}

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
