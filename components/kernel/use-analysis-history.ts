"use client";

import * as React from "react";

import { latestAnalysis, saveAnalysis, type SavedAnalysis } from "@/lib/db";
import type { ScoreBoard } from "@/lib/kernel/dashboard";

/*
 * Auto-save each completed analysis and hand back the previous one of the
 * same sport+variant, so the dashboard can show a "since last time"
 * comparison. Runs on the client only (IndexedDB), saves exactly once per
 * genuinely new result (deduped by a value signature so re-renders and the
 * ticking status label never re-save), and fetches the prior result BEFORE
 * saving the new one so the comparison is against the real previous.
 *
 * `clip` identifies the footage. While it stays the same, a changed result is
 * a correction: it replaces that clip's record and still compares against the
 * swing before it, never against an earlier edit of itself.
 */
export function useAnalysisHistory(
  sport: string | undefined,
  variant: string | undefined,
  board: ScoreBoard,
  clip?: string,
): { previous: SavedAnalysis | null } {
  const [previous, setPrevious] = React.useState<SavedAnalysis | null>(null);
  const savedSig = React.useRef<string | null>(null);
  const savedClip = React.useRef<{ clip: string; id: string } | null>(null);

  // A stable fingerprint of this result: same numbers => same analysis.
  const signature =
    sport && variant && board.overall !== null
      ? JSON.stringify({
          sport,
          variant,
          overall: board.overall,
          m: board.categories.map((c) => [c.key, c.value] as const),
        })
      : null;

  React.useEffect(() => {
    if (!signature || !sport || !variant) return;
    if (savedSig.current === signature) return; // already handled this result
    savedSig.current = signature;
    if (!clip) savedClip.current = null;
    else if (savedClip.current?.clip !== clip) {
      savedClip.current = { clip, id: crypto.randomUUID() };
    }
    const id = savedClip.current?.id;

    let cancelled = false;
    void (async () => {
      try {
        const prior = await latestAnalysis(sport, variant, id);
        if (!cancelled) setPrevious(prior ?? null);
        await saveAnalysis({
          sport,
          variant,
          overall: board.overall,
          metrics: board.categories.map((c) => ({
            key: c.key,
            label: c.label,
            value: c.value,
            target: c.target,
            verdict: c.verdict,
            score: c.score,
          })),
        }, id);
      } catch {
        // Persistence unavailable (private mode): comparison just stays empty.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [signature, sport, variant, board, clip]);

  return { previous };
}
