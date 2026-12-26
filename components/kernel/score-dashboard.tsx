"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";

import { FitRecommendations } from "@/components/fit/fit-recommendations";
import { ComparisonStrip } from "@/components/kernel/comparison-strip";
import { KeyFrameFilmstrip } from "@/components/kernel/key-frame-filmstrip";
import { ScoreRing } from "@/components/kernel/score-ring";
import { useAnalysisHistory } from "@/components/kernel/use-analysis-history";
import { formatByUnit } from "@/lib/format";
import type { ConfidenceReport } from "@/lib/kernel/confidence";
import { buildScoreBoard, type MetricInput } from "@/lib/kernel/dashboard";
import type { KeyFrameSpec } from "@/lib/kernel/keyframes";
import type { Finding } from "@/lib/kernel/rules";
import type { ScoreTone } from "@/lib/kernel/scoring";
import { cn } from "@/lib/utils";

/*
 * The scored results dashboard (SportFits flagship): an overall technique
 * score, a sub-score per category shown as a fun gauge, plain-language reads,
 * the key-frame stick-figure filmstrip, what is looking good, and the one
 * change to try. Sport-agnostic: every sport feeds it the same MetricInput
 * list and findings the verdict cards already use. Honest by construction:
 * the header says a score is a range readout, not a grade, and the numbers
 * stay PLACEHOLDER until an expert confirms them.
 */

const TONE_CHIP: Record<ScoreTone, string> = {
  great: "bg-accent/15 text-ink",
  good: "bg-accent/15 text-ink",
  watch: "bg-warn/15 text-ink",
  work: "bg-danger/15 text-ink",
};

export type ScoreDashboardProps = {
  /** Section title, e.g. "Swing analysis". */
  title: string;
  /** Plain intro under the title. */
  intro: string;
  /** The metrics to score (same shape as the verdict cards). */
  metrics: MetricInput[];
  /** The one-change-at-a-time findings for the considerations block. */
  primary: Finding | null;
  secondary: Finding[];
  drillsBase: string;
  allClearNote?: string;
  /** Optional key frames with the video to pull stills from. */
  keyFrames?: KeyFrameSpec[];
  videoUrl?: string;
  aspect?: number;
  /** Deep link into the rabbit hole for this sport's sources, e.g.
   * "/method#cycling". Shown as the "where these ranges come from" link. */
  rabbitHoleHref?: string;
  /** When set, the analysis is auto-saved on-device and compared against the
   * previous result of the same sport+variant. Variant is the like-for-like
   * unit (a swing, a squat, a gait). */
  historySport?: string;
  historyVariant?: string;
  /** Identifies the footage, so correcting a result replaces its record. */
  historyClip?: string;
  /** Shown in place of the tip when there is no tip we can stand behind, so
   * an untrusted clip never reads as "everything is in range". */
  tipNote?: string;
  /** Banners rendered above the score (confidence, data-quality warnings). */
  banners?: React.ReactNode;
  /** Result confidence. When below "high", a banner leads with the caveat and
   * how to re-film, so a noisy capture never reads as a confident result. */
  confidence?: ConfidenceReport | null;
  /** The clip failed its checks; saved with the result so history can say so. */
  historyRough?: boolean;
  /** Put the one change to try straight after the score. */
  tipFirst?: boolean;
  /** Rendered right after the tip. */
  afterTip?: React.ReactNode;
  /** Sport-specific extras and the disclaimer, rendered at the end. */
  children?: React.ReactNode;
};

function ConfidenceNote({ confidence }: { confidence: ConfidenceReport }) {
  if (confidence.level === "high") return null;
  const low = confidence.level === "low";
  return (
    <div
      role="note"
      aria-label="Result confidence"
      className={cn(
        "flex flex-col gap-2 rounded-md border p-4",
        low ? "border-danger/50 bg-danger/10" : "border-warn/50 bg-warn/10",
      )}
    >
      <p className="text-sm font-medium text-ink">
        {low
          ? "Low-confidence read: the numbers below may be off."
          : "Fair-confidence read: worth a second clip to be sure."}
      </p>
      {confidence.reasons.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {confidence.reasons.map((r) => (
            <li key={r} className="text-sm leading-relaxed text-ink-muted">
              {r}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-sm leading-relaxed text-ink-muted">
        A steady clip with your whole body in frame and good light gives the
        most reliable read.
      </p>
    </div>
  );
}

function CategoryCard({
  label,
  hint,
  plain,
  score,
  tone,
  valueText,
  rangeText,
}: {
  label: string;
  hint: string;
  plain: string;
  score: number;
  tone: ScoreTone;
  valueText: string;
  rangeText: string;
}) {
  return (
    <div className="flex items-center gap-4 rounded-lg border border-line bg-surface p-4">
      <ScoreRing score={score} tone={tone} size={64} stroke={6} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-ink">{label}</span>
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
              TONE_CHIP[tone],
            )}
          >
            {plain}
          </span>
        </div>
        <p className="text-xs leading-relaxed text-ink-muted">{hint}</p>
        <p className="text-xs text-ink-muted">
          You{" "}
          <span className="measurement text-ink">{valueText}</span>
          {"  "}vs range{" "}
          <span className="measurement text-ink">{rangeText}</span>
        </p>
      </div>
    </div>
  );
}

export function ScoreDashboard({
  title,
  intro,
  metrics,
  primary,
  secondary,
  drillsBase,
  allClearNote,
  keyFrames,
  videoUrl,
  aspect,
  rabbitHoleHref = "/method",
  historySport,
  historyVariant,
  historyClip,
  tipNote,
  banners,
  confidence,
  historyRough,
  tipFirst = false,
  afterTip,
  children,
}: ScoreDashboardProps) {
  const board = React.useMemo(() => buildScoreBoard(metrics), [metrics]);
  const { previous } = useAnalysisHistory(
    historySport,
    historyVariant,
    board,
    historyClip,
    historyRough,
  );

  // The one change to try, and whatever the sport hangs under it.
  const tip = (
    <>
      <div className="flex flex-col gap-3">
        <h3 id="tip" className="scroll-mt-32 text-lg font-semibold text-ink">
          Considerations
        </h3>
        {tipNote && !primary ? (
          <p
            role="status"
            className="rounded-md border border-line bg-surface p-5 text-sm leading-relaxed text-ink"
          >
            {tipNote}
          </p>
        ) : (
          <FitRecommendations
            primary={primary}
            secondary={secondary}
            drillsBase={drillsBase}
            allClearNote={allClearNote}
          />
        )}
      </div>
      {afterTip}
    </>
  );

  return (
    <section className="flex flex-col gap-8 border-t border-line pt-8">
      <div className="flex flex-col gap-1">
        <h2
          id="results"
          tabIndex={-1}
          className="scroll-mt-32 text-xl font-semibold text-ink outline-none"
        >
          {title}
        </h2>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          {intro}
        </p>
      </div>

      {confidence ? <ConfidenceNote confidence={confidence} /> : null}

      {banners}

      {/* Overall score hero. */}
      {board.overall !== null && board.grade ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-line bg-surface p-6 sm:flex-row sm:gap-6">
          <ScoreRing
            score={board.overall}
            tone={board.grade.tone}
            size={132}
            stroke={11}
          />
          <div className="flex flex-col gap-1 text-center sm:text-left">
            <p className="measurement text-xs font-medium uppercase tracking-wide text-accent">
              Technique score
            </p>
            <p className="text-2xl font-semibold text-ink">
              {board.grade.label}
            </p>
            <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
              Your categories, averaged. A score is a plain read of how close
              each measured angle sits to a sensible range, not an expert
              grade, and 10 means dialed in. The ranges are sensible starting
              points, not the last word.
            </p>
            <Link
              href={rabbitHoleHref}
              className="inline-flex items-center gap-1 self-center text-sm text-accent underline-offset-2 hover:underline sm:self-start"
            >
              Where these ranges come from
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : null}

      {/* Progress since the previous saved analysis of this kind. A rough read
          is no fair comparison. */}
      {previous && !historyRough ? <ComparisonStrip board={board} previous={previous} /> : null}

      {tipFirst ? tip : null}

      {/* Sub-scores. */}
      {board.categories.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3
            id="scores"
            className="scroll-mt-32 text-lg font-semibold text-ink"
          >
            Category scores
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {board.categories.map((c) => (
              <CategoryCard
                key={c.key}
                label={c.label}
                hint={c.hint}
                plain={c.plain}
                score={c.score}
                tone={c.tone}
                valueText={formatByUnit(c.value, c.target.unit)}
                rangeText={`${formatByUnit(c.target.low, c.target.unit)} to ${formatByUnit(c.target.high, c.target.unit)}`}
              />
            ))}
          </div>
        </div>
      ) : null}

      {/* What is looking good. */}
      {board.highlights.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Sparkles className="size-4 text-accent" aria-hidden="true" />
            Looking good
          </h3>
          <ul className="flex flex-wrap gap-2">
            {board.highlights.map((h) => (
              <li
                key={h.key}
                className="inline-flex items-center gap-2 rounded-full border border-accent/40 bg-accent/10 px-3 py-1.5 text-sm text-ink"
              >
                <span className="font-medium">{h.label}</span>
                <span className="measurement text-xs text-ink-muted">
                  {formatByUnit(h.value, h.target.unit)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Key frames with stick-figure overlay. Renders from pose data alone;
          the video still is an enhancement when a local URL is present. */}
      {keyFrames && keyFrames.length > 0 ? (
        <KeyFrameFilmstrip
          videoUrl={videoUrl}
          frames={keyFrames}
          aspect={aspect}
        />
      ) : null}

      {tipFirst ? null : tip}

      {children}
    </section>
  );
}
