import { describe, expect, it } from "vitest";

import { golfSwingVariant, type SavedAnalysis } from "@/lib/db";
import type { SwingReport } from "@/lib/sports/golf/biomechanics";
import {
  canSaveSwing,
  followSwing,
  NO_SWING_ON_SCREEN,
  parseTyped,
  smashFactor,
  swingTrends,
  type SwingClips,
} from "@/lib/sports/golf/history";
import {
  computeGolfVerdicts,
  extractMeasuredSwing,
} from "@/lib/sports/golf/rules";

describe("golfSwingVariant", () => {
  // Only the fields extractMeasuredSwing reads.
  const full = {
    tempoRatio: 3,
    spineChangeDeg: 4,
    headDriftPct: 5,
    shoulderTurnPct: 40,
    hipTurnPct: 20,
    hipSlidePct: 10,
    leadArmAtTopDeg: 170,
  } as unknown as SwingReport;
  const keys = (dtl: SwingReport | null, face: SwingReport | null) =>
    computeGolfVerdicts(extractMeasuredSwing(dtl, face)).map((v) => v.id);

  it("agrees with what each view actually measures", () => {
    expect(golfSwingVariant(keys(full, null))).toBe("swing-dtl");
    expect(golfSwingVariant(keys(null, full))).toBe("swing-face");
    expect(golfSwingVariant(keys(full, full))).toBe("swing-both");
  });

  it("takes a row with only shared numbers as down the line", () => {
    expect(golfSwingVariant(["tempo", "headDrift"])).toBe("swing-dtl");
  });
});

describe("parseTyped", () => {
  it("reads numbers, signs, decimal commas and thousands", () => {
    expect(parseTyped(" 101.5 ")).toBe(101.5);
    expect(parseTyped("-3")).toBe(-3);
    expect(parseTyped("\u22122,5")).toBe(-2.5);
    expect(parseTyped("2,500")).toBe(2500);
  });

  it("tells empty from unreadable", () => {
    expect(parseTyped("  ")).toBeUndefined();
    for (const bad of ["fast", "1e3", "-", "0x10", "1.2.3"]) {
      expect(parseTyped(bad)).toBeNull();
    }
  });
});

describe("smashFactor", () => {
  it("needs both speeds", () => {
    expect(smashFactor({ ballSpeedMph: 150, clubSpeedMph: 100 })).toBe(1.5);
    expect(smashFactor({ ballSpeedMph: 150 })).toBeNull();
    expect(smashFactor({ ballSpeedMph: 150, clubSpeedMph: 0 })).toBeNull();
    expect(smashFactor(undefined)).toBeNull();
  });
});

describe("swingTrends", () => {
  const row = (
    createdAt: number,
    overall: number,
    extra: Partial<SavedAnalysis> = {},
  ): SavedAnalysis => ({
    id: String(createdAt),
    sport: "golf",
    variant: "swing-dtl",
    overall,
    metrics: [],
    createdAt,
    ...extra,
  });

  it("runs oldest to newest within one view, without rough reads", () => {
    const newestFirst = [
      row(4, 9),
      row(3, 1, { rough: true }),
      row(2, 2, { variant: "swing-face" }),
      row(1, 5),
    ];
    const views = swingTrends(newestFirst);
    expect(views.map((v) => v.variant)).toEqual(["swing-dtl"]);
    expect(views[0]?.trends[0]?.values).toEqual([5, 9]);
  });

  it("follows the score only over runs that measured the same things", () => {
    const metric = (key: string) => ({
      key,
      label: key,
      value: 1,
      target: { low: 0, high: 2, margin: 1, unit: "deg" as const },
      verdict: "in_range" as const,
      score: 9,
    });
    const both = [metric("tempo"), metric("headDrift")];
    const [view] = swingTrends([
      row(3, 9, { metrics: both }),
      row(2, 2, { metrics: [metric("headDrift")] }),
      row(1, 5, { metrics: [...both].reverse() }),
    ]);
    expect(view?.trends.find((t) => t.key === "overall")?.values).toEqual([
      5, 9,
    ]);
    expect(
      view?.trends.find((t) => t.key === "headDrift")?.values,
    ).toHaveLength(3);
  });
});

describe("which record the clips on screen save to", () => {
  // Each step: the clips loaded, then the ones with a result (all, if left out).
  const play = (steps: Array<[SwingClips, string[]?]>) => {
    let swing = NO_SWING_ON_SCREEN;
    const saved = new Map<string, string>();
    for (const [clips, results] of steps) {
      const shown = [clips.dtl, clips.face].filter((id) => id !== undefined);
      const done = results ?? shown;
      swing = followSwing(swing, clips, done);
      expect(followSwing(swing, clips, done)).toBe(swing);
      if (swing.name && canSaveSwing(swing, done)) {
        saved.set(swing.name, [...done].sort().join("+"));
      }
    }
    return [...saved.values()];
  };
  const pair = { dtl: "d1", face: "f1" };

  it("adds the other view to the same record", () => {
    expect(play([[{ dtl: "d1" }], [pair, ["d1"]], [pair]])).toEqual(["d1+f1"]);
  });

  it("keeps both numbers when one view is analyzed again or removed", () => {
    expect(play([[pair], [pair, ["f1"]]])).toEqual(["d1+f1"]);
    expect(play([[pair], [{ face: "f1" }]])).toEqual(["d1+f1"]);
  });

  it("keeps the last swing when the next one replaces either view first", () => {
    const d2 = { dtl: "d2", face: "f1" };
    const f2 = { dtl: "d1", face: "f2" };
    const next = { dtl: "d2", face: "f2" };
    expect(
      play([
        [pair],
        [{ face: "f1" }],
        [d2, ["f1"]],
        [d2],
        [{ dtl: "d2" }],
        [next, ["d2"]],
        [next],
      ]),
    ).toEqual(["d1+f1", "d2+f2"]);
    expect(
      play([
        [pair],
        [{ dtl: "d1" }],
        [f2, ["d1"]],
        [f2],
        [{ face: "f2" }],
        [next, ["f2"]],
        [next],
      ]),
    ).toEqual(["d1+f1", "d2+f2"]);
  });

  it("starts a new record for the next clip of a single view", () => {
    expect(play([[{ dtl: "d1" }], [{ dtl: "d2" }]])).toEqual(["d1", "d2"]);
  });

  it("follows a clip that moves to the other view", () => {
    expect(play([[{ dtl: "c" }], [{ face: "c" }]])).toEqual(["c"]);
    expect(
      play([
        [{ dtl: "c" }],
        [{ dtl: "c", face: "x" }, ["c"]],
        [{ dtl: "x", face: "c" }, []],
        [{ dtl: "x", face: "c" }],
      ]),
    ).toEqual(["c+x"]);
  });
});
