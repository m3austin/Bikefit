import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { ComparisonStrip } from "@/components/kernel/comparison-strip";
import type { SavedAnalysis } from "@/lib/db";
import { buildScoreBoard, type MetricInput } from "@/lib/kernel/dashboard";

const metric = (key: string, value: number): MetricInput => ({
  key,
  label: key,
  hint: "",
  value,
  target: { low: 0, high: 10, margin: 5, unit: "deg" },
  verdict: "in_range",
});

const previous = (metrics: MetricInput[]): SavedAnalysis => {
  const board = buildScoreBoard(metrics);
  return {
    id: "p",
    sport: "golf",
    variant: "swing-dtl",
    overall: board.overall,
    metrics: board.categories,
    createdAt: 0,
  };
};

const show = (now: MetricInput[], before: MetricInput[]) =>
  render(
    <ComparisonStrip board={buildScoreBoard(now)} previous={previous(before)} />,
  );

const LEFT_OUT = /overall scores are left out/;

describe("ComparisonStrip", () => {
  it("compares overall scores when both runs scored the same numbers", () => {
    show([metric("a", 5), metric("b", 5)], [metric("b", 14), metric("a", 5)]);
    expect(screen.queryByText(LEFT_OUT)).not.toBeInTheDocument();
    expect(screen.getByText("10.0")).toBeInTheDocument();
    expect(screen.getByText("b")).toBeInTheDocument();
  });

  it("leaves the overall scores out when the sets differ", () => {
    show([metric("a", 5)], [metric("a", 14), metric("b", 5)]);
    expect(screen.getByText(LEFT_OUT)).toBeInTheDocument();
    expect(screen.queryByText("10.0")).not.toBeInTheDocument();
    expect(screen.getByText("14.0°")).toBeInTheDocument();
  });

  it("shows nothing when the runs share no numbers", () => {
    const { container } = show([metric("a", 5)], [metric("b", 5)]);
    expect(container).toBeEmptyDOMElement();
  });
});
