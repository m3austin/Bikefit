import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

import { useAnalysisHistory } from "@/components/kernel/use-analysis-history";
import { eraseAll, listAnalyses, saveAnalysis } from "@/lib/db";
import { buildScoreBoard } from "@/lib/kernel/dashboard";

// A new board object on every render, as a parent that rebuilds metrics gives.
const board = () =>
  buildScoreBoard([
    {
      key: "tempo",
      label: "Tempo",
      hint: "",
      value: 3,
      target: { low: 2.5, high: 3.5, margin: 0.5, unit: "ratio" },
      verdict: "in_range",
    },
  ]);

beforeEach(async () => {
  await eraseAll();
});

describe("useAnalysisHistory", () => {
  it("still finds the previous swing under StrictMode, and saves rough changes onto the same row", async () => {
    const before = await saveAnalysis({
      sport: "golf",
      variant: "swing-dtl",
      overall: 5,
      metrics: [],
    });
    const { result, rerender } = renderHook(
      ({ rough }) =>
        useAnalysisHistory("golf", "swing-dtl", board(), "clip", rough),
      { wrapper: React.StrictMode, initialProps: { rough: false } },
    );
    rerender({ rough: false });
    await waitFor(() => expect(result.current.previous?.id).toBe(before.id));

    rerender({ rough: true });
    await waitFor(async () => {
      const rows = await listAnalyses("golf");
      expect(rows).toHaveLength(2);
      expect(rows.some((r) => r.rough)).toBe(true);
    });
    expect(result.current.previous?.id).toBe(before.id);
  });
});
