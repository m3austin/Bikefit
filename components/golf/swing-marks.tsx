"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";

import type { PlayerControls } from "@/components/kernel/video-workspace";
import { Button } from "@/components/ui/button";
import {
  MARK_IDS,
  type MarkId,
  type SwingMarks,
} from "@/lib/sports/golf/biomechanics";
import { placeMark } from "@/lib/sports/golf/swing-check";
import { cn } from "@/lib/utils";

/*
 * Check and correct the three moments the numbers hang on. Works on the
 * workspace's own player: step to a frame, then set the mark there. Also the
 * way in when the app could not find a swing by itself.
 */

/** The analysis samples at 60 fps, so this is one sample. */
const STEP_MS = 1000 / 60;

const MARK_COPY: Record<MarkId, { label: string; hint: string }> = {
  takeaway: {
    label: "Takeaway",
    hint: "Your hands start moving away from the ball.",
  },
  top: { label: "Top", hint: "The club changes direction." },
  impact: { label: "Impact", hint: "The closest frame to the strike." },
};

export function SwingMarkEditor({
  id,
  player,
  marks,
  placed,
  readFromMs,
  readToMs,
  hasResults,
  onChange,
}: {
  /** Anchor for links to these controls. */
  id: string;
  player: PlayerControls;
  /** The marks in use, the app's and the golfer's together. */
  marks: Partial<SwingMarks>;
  /** Only the ones the golfer set. */
  placed: Partial<SwingMarks>;
  /** The part of the clip that was read closely. */
  readFromMs: number;
  readToMs: number;
  hasResults: boolean;
  onChange: (placed: Partial<SwingMarks>) => void;
}) {
  const [problem, setProblem] = React.useState<string | null>(null);
  const titleId = React.useId();
  const missing = MARK_IDS.filter((id) => marks[id] === undefined);
  const anyPlaced = Object.keys(placed).length > 0;

  const setHere = (id: MarkId) => {
    const tMs = player.hold();
    if (tMs < readFromMs - STEP_MS || tMs > readToMs + STEP_MS) {
      setProblem(
        `We only read ${(readFromMs / 1000).toFixed(1)} s to ${(readToMs / 1000).toFixed(1)} s of this clip closely. If your swing is somewhere else, trim to it below and analyze again.`,
      );
      return;
    }
    const result = placeMark(marks, id, tMs);
    setProblem(result.ok ? null : result.reason);
    if (result.ok) onChange({ ...placed, [id]: tMs });
  };

  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="flex scroll-mt-32 flex-col gap-4 rounded-md border border-line bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-sm font-medium text-ink">
          {missing.length > 0
            ? "Place the three moments yourself"
            : "Check your three moments"}
        </h3>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          Every number depends on these. If one looks off, step to the right
          frame and set it. The results update straight away.
        </p>
        {hasResults ? (
          <a
            href="#results"
            className="inline-flex min-h-11 items-center self-start text-sm text-accent underline underline-offset-2"
          >
            Back to your results
          </a>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => player.step(-STEP_MS)}
        >
          <ChevronLeft />
          Step back
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => player.step(STEP_MS)}
        >
          Step forward
          <ChevronRight />
        </Button>
        <span className="measurement text-sm text-ink-muted">
          Now at {(player.currentTMs / 1000).toFixed(2)} s
        </span>
      </div>

      <ul className="flex flex-col gap-3">
        {MARK_IDS.map((id) => {
          const { label, hint } = MARK_COPY[id];
          const t = marks[id];
          const mine = placed[id] !== undefined;
          return (
            <li
              key={id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3"
            >
              <div className="flex min-w-40 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                  {label}
                  {t !== undefined ? (
                    <>
                      <span className="measurement">
                        {(t / 1000).toFixed(2)} s
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px]",
                          mine
                            ? "bg-accent/15 text-ink"
                            : "bg-surface-2 text-ink-muted",
                        )}
                      >
                        {mine ? "Set by you" : "Found by the app"}
                      </span>
                    </>
                  ) : (
                    <span className="font-normal text-ink-muted">Not set</span>
                  )}
                </span>
                <span className="text-xs text-ink-muted">{hint}</span>
              </div>
              <div className="flex gap-2">
                {t !== undefined ? (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Go to ${label.toLowerCase()}`}
                    onClick={() => {
                      player.hold();
                      player.seek(t);
                    }}
                  >
                    Go to
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  aria-label={`Set ${label.toLowerCase()} here`}
                  onClick={() => setHere(id)}
                >
                  Set here
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <p role="status" className="text-sm text-ink empty:hidden">
        {problem}
      </p>

      {anyPlaced ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          onClick={() => {
            setProblem(null);
            onChange({});
          }}
        >
          <RotateCcw />
          Undo my marks
        </Button>
      ) : null}
    </section>
  );
}
