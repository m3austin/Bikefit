import { describe, expect, it } from "vitest";

import type { TimedFrame } from "@/lib/kernel/tracking";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";
import {
  buildSwingReport,
  tempoFromMarks,
  type MarkId,
  type SwingMarks,
} from "@/lib/sports/golf/biomechanics";
import {
  checkSwing,
  completeMarks,
  measureHipShift,
  measureHipsToBall,
  placeMark,
  SWING_CHECKS,
  torsoTiltDeg,
  trustedReport,
  type SwingRecheck,
} from "@/lib/sports/golf/swing-check";

const MARKS: SwingMarks = { takeaway: 0, top: 900, impact: 1200 };

type Knobs = {
  /** Shoulder midpoint offset from the hips, in picture widths. */
  leanX?: number;
  hipX?: number;
  handsY?: number;
  visibility?: number;
  /** Shrinks the whole body about the hips. */
  scale?: number;
  stance?: number;
};

/** A square-picture golfer: hips at 0.55, shoulders 0.2 above, ankles below. */
function golfer({
  leanX = 0,
  hipX = 0.5,
  handsY = 0.6,
  visibility = 1,
  scale = 1,
  stance = 0.2,
}: Knobs = {}): PoseFrame {
  const at = (dx: number, dy: number) => ({
    x: hipX + dx * scale,
    y: 0.55 + dy * scale,
    z: 0,
    visibility,
  });
  const frame: PoseFrame = Array.from({ length: 33 }, () => ({
    x: 0,
    y: 0,
    z: 0,
    visibility: 0,
  }));
  frame[LANDMARK.NOSE] = at(leanX, -0.3);
  frame[LANDMARK.LEFT_SHOULDER] = at(leanX - 0.06, -0.2);
  frame[LANDMARK.RIGHT_SHOULDER] = at(leanX + 0.06, -0.2);
  frame[LANDMARK.LEFT_HIP] = at(-0.05, 0);
  frame[LANDMARK.RIGHT_HIP] = at(0.05, 0);
  // Feet stay planted while the hips move.
  frame[LANDMARK.LEFT_ANKLE] = { ...at(0, 0.35), x: 0.5 - stance / 2 };
  frame[LANDMARK.RIGHT_ANKLE] = { ...at(0, 0.35), x: 0.5 + stance / 2 };
  frame[LANDMARK.LEFT_WRIST] = { x: hipX, y: handsY, z: 0, visibility };
  frame[LANDMARK.RIGHT_WRIST] = { x: hipX, y: handsY, z: 0, visibility };
  return frame;
}

const steady = (k: Knobs) => ({
  at: [golfer(k)],
  nearby: [[golfer(k)], [golfer(k)]],
});

function recheck(over: Partial<Record<MarkId, Knobs>> = {}): SwingRecheck {
  return {
    takeaway: steady({ handsY: 0.6, ...over.takeaway }),
    top: steady({ handsY: 0.3, ...over.top }),
    impact: steady({ handsY: 0.6, ...over.impact }),
  };
}

const ids = (r: SwingRecheck, view: "dtl" | "face" = "dtl", marks = MARKS) =>
  checkSwing(marks, r, 1, view).issues.map((i) => i.id);

describe("tempo from marks", () => {
  it("reads 0, 0.90 and 1.20 seconds as 3:1", () => {
    expect(tempoFromMarks(MARKS)).toBeCloseTo(3);
  });

  it("refuses zero and reversed intervals", () => {
    expect(tempoFromMarks({ takeaway: 0, top: 900, impact: 900 })).toBeNull();
    expect(tempoFromMarks({ takeaway: 900, top: 0, impact: 1200 })).toBeNull();
  });
});

describe("placing marks", () => {
  it("moves a mark that stays in order", () => {
    const r = placeMark(MARKS, "top", 800);
    expect(r).toEqual({ ok: true, marks: { ...MARKS, top: 800 } });
  });

  it("names the mark that is in the way", () => {
    const late = placeMark(MARKS, "top", 1200);
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.reason).toContain("before your impact");
    const early = placeMark(MARKS, "impact", 900);
    expect(early.ok).toBe(false);
    if (!early.ok) expect(early.reason).toContain("after your top");
  });

  it("builds a full set from nothing, in any order", () => {
    const a = placeMark({}, "impact", 1200);
    if (!a.ok) throw new Error("fixture");
    expect(completeMarks(a.marks)).toBeNull();
    const b = placeMark(a.marks, "takeaway", 0);
    if (!b.ok) throw new Error("fixture");
    const c = placeMark(b.marks, "top", 900);
    if (!c.ok) throw new Error("fixture");
    expect(completeMarks(c.marks)).toEqual(MARKS);
  });
});

describe("torso tilt", () => {
  it("reads a vertical torso as 0 and equal offsets as 45 degrees", () => {
    expect(torsoTiltDeg(golfer(), 1)).toBeCloseTo(0);
    expect(torsoTiltDeg(golfer({ leanX: 0.2 }), 1)).toBeCloseTo(45);
  });

  it("corrects for the picture shape", () => {
    // Half as wide as tall: a 0.4-width offset is only 0.2 heights.
    expect(torsoTiltDeg(golfer({ leanX: 0.4 }), 0.5)).toBeCloseTo(45);
  });

  it("refuses joints it cannot see clearly", () => {
    expect(torsoTiltDeg(golfer({ visibility: 0.59 }), 1)).toBeNull();
  });
});

describe("hip shift", () => {
  it("reads 20 px over a 200 px stance as 10 percent", () => {
    // In a 1000 px picture: hips move 0.02, ankles sit 0.2 apart.
    const shift = measureHipShift(recheck({ top: { hipX: 0.52 } }), 1);
    expect(shift?.pct).toBeCloseTo(10);
    expect(shift?.direction).toBe("right");
  });

  it("reports the other way, and no movement", () => {
    expect(measureHipShift(recheck({ top: { hipX: 0.48 } }), 1)?.direction).toBe(
      "left",
    );
    expect(measureHipShift(recheck(), 1)?.direction).toBe("none");
  });

  it("refuses to measure by feet that are together", () => {
    expect(measureHipShift(recheck({ takeaway: { stance: 0.02 } }), 1)).toBeNull();
  });

  it("belongs to the face-on view only", () => {
    expect(checkSwing(MARKS, recheck(), 1, "dtl").hipShift).toBeNull();
    expect(checkSwing(MARKS, recheck(), 1, "face").hipShift).not.toBeNull();
  });
});

describe("hips toward the ball", () => {
  /** From behind: hands hang `reach` picture widths from the hips. The body is
   * 0.65 tall, so 0.0325 across is 5 percent. */
  const behind = (reach: number, impactHipX: number) => {
    const r = recheck({ impact: { hipX: impactHipX } });
    for (const d of [r.takeaway, r.top, r.impact]) {
      for (const [f] of [d.at, ...d.nearby]) {
        for (const i of [LANDMARK.LEFT_WRIST, LANDMARK.RIGHT_WRIST]) {
          f![i] = { ...f![i]!, x: 0.5 + reach };
        }
      }
    }
    return r;
  };
  const hide = (frame: PoseFrame | undefined, i: number) => {
    frame![i] = { ...frame![i]!, visibility: 0.2 };
  };

  it("signs the move by where the hands hang, for either hand", () => {
    const right = measureHipsToBall(behind(0.1, 0.5325), 1);
    expect(right?.pct).toBeCloseTo(5);
    expect(right?.direction).toBe("toward");
    expect(measureHipsToBall(behind(-0.1, 0.4675), 1)?.direction).toBe("toward");
    expect(measureHipsToBall(behind(-0.1, 0.5325), 1)?.direction).toBe("away");
  });

  it("treats a move the size of tracking noise as none", () => {
    expect(measureHipsToBall(behind(0.1, 0.51), 1)?.direction).toBe("none");
  });

  it("measures over the same foot when the other is hidden at impact", () => {
    const r = behind(0.1, 0.5325);
    [r.impact.at, ...r.impact.nearby].forEach(([f]) =>
      hide(f, LANDMARK.LEFT_ANKLE),
    );
    expect(measureHipsToBall(r, 1)?.pct).toBeCloseTo(5);
    [r.impact.at, ...r.impact.nearby].forEach(([f]) =>
      hide(f, LANDMARK.RIGHT_ANKLE),
    );
    expect(measureHipsToBall(r, 1)).toBeNull();
  });

  it("refuses when the ball side or a joint is unclear", () => {
    expect(measureHipsToBall(behind(0.01, 0.5325), 1)).toBeNull();
    const r = behind(0.1, 0.5325);
    hide(r.takeaway.at[0], LANDMARK.LEFT_HIP);
    expect(measureHipsToBall(r, 1)).toBeNull();
  });

  it("belongs to the down-the-line view only", () => {
    const r = behind(0.1, 0.5325);
    expect(checkSwing(MARKS, r, 1, "dtl").hipsToBall).not.toBeNull();
    expect(checkSwing(MARKS, r, 1, "face").hipsToBall).toBeNull();
  });
});

describe("clip checks", () => {
  it("passes a clean swing and reads the posture change with its sign", () => {
    const c = checkSwing(
      MARKS,
      recheck({ takeaway: { leanX: 0.2 }, impact: { leanX: 0.1 } }),
      1,
      "dtl",
    );
    expect(c.issues).toEqual([]);
    expect(c.tiltAtTakeawayDeg).toBeCloseTo(45);
    expect(c.tiltNearImpactDeg).toBeCloseTo(26.57, 1);
    expect(c.tiltChangeDeg ?? 0).toBeLessThan(0);
  });

  it("reports a blank clip as nobody found", () => {
    const none = { at: [], nearby: [[], []] };
    const c = checkSwing(
      MARKS,
      { takeaway: none, top: none, impact: none },
      1,
      "dtl",
    );
    expect(c.issues.map((i) => i.id)).toEqual(["not-found"]);
    expect(c.tiltChangeDeg).toBeNull();
  });

  it("catches a still clip", () => {
    expect(ids(recheck({ top: { handsY: 0.6 } }))).toEqual(["hands-flat"]);
  });

  it("catches low confidence at a mark", () => {
    expect(ids(recheck({ impact: { visibility: 0.55 } }))).toContain(
      "hidden-joints",
    );
  });

  it("accepts one foot hiding the other from behind, not face on", () => {
    const r = recheck();
    const hide = (frame?: PoseFrame) => {
      const ankle = frame?.[LANDMARK.LEFT_ANKLE];
      if (frame && ankle) {
        frame[LANDMARK.LEFT_ANKLE] = { ...ankle, visibility: 0.2 };
      }
    };
    [r.impact.at, ...r.impact.nearby].forEach((poses) => hide(poses[0]));
    expect(ids(r, "dtl")).toEqual([]);
    expect(ids(r, "face")).toEqual(["hidden-joints"]);
  });

  it("needs a neighbouring frame to agree that a joint is visible", () => {
    const r = recheck();
    r.top.nearby = [[golfer({ visibility: 0.2 })], []];
    expect(ids(r)).toContain("hidden-joints");
  });

  it("catches a golfer who is tiny in the picture", () => {
    const small = { scale: 0.4 };
    expect(
      ids(recheck({ takeaway: small, top: small, impact: small })),
    ).toContain("small-subject");
  });

  it("flags a second person, not a double detection or a distant one", () => {
    const withOther = (k: Knobs) => {
      const r = recheck();
      r.top.at.push(golfer(k));
      return ids(r);
    };
    expect(withOther({ hipX: 0.9 })).toContain("second-person");
    expect(withOther({ hipX: 0.51 })).toEqual([]);
    expect(withOther({ hipX: 0.9, scale: 0.3 })).toEqual([]);
  });

  it("flags slow motion against tempo only", () => {
    const slow = { takeaway: 0, top: 3600, impact: 4800 };
    const [issue] = checkSwing(slow, recheck(), 1, "dtl").issues;
    expect(issue?.id).toBe("slow-motion");
    expect(issue?.affects).toBe("tempo");
  });

  it("flags a clip known to be slowed, and a long downswing in real time", () => {
    const issues = (marks: SwingMarks, slow: number) =>
      checkSwing(marks, recheck(), 1, "dtl", slow).issues.map((i) => [
        i.id,
        i.affects,
      ]);
    expect(issues(MARKS, 1)).toEqual([]);
    expect(issues({ takeaway: 0, top: 3600, impact: 4800 }, 4)).toEqual([
      ["slow-motion", "tempo"],
    ]);
  });

  it("flags posture readings that disagree by more than the limit", () => {
    const r = recheck();
    r.impact.nearby = [[golfer({ leanX: 0.06 })], [golfer()]];
    const spread = torsoTiltDeg(golfer({ leanX: 0.06 }), 1) ?? 0;
    expect(spread).toBeGreaterThan(SWING_CHECKS.maxTiltSpreadDeg);
    expect(ids(r)).toEqual(["posture-unsteady"]);
    expect(ids(r, "face")).toEqual([]);
  });
});

/** Hands up and back at 60 fps, with address held to 600 ms. */
function clip(): TimedFrame[] {
  const out: TimedFrame[] = [];
  for (let t = 0; t <= 2600; t += 1000 / 60) {
    let handsY = 0.7;
    if (t > 600 && t <= 1500) handsY = 0.7 - 0.4 * ((t - 600) / 900);
    else if (t > 1500 && t <= 1800) handsY = 0.3 + 0.42 * ((t - 1500) / 300) ** 2;
    else if (t > 1800) handsY = Math.max(0.3, 0.72 - (t - 1800) / 1000);
    out.push({ tMs: t, frame: golfer({ handsY }) });
  }
  return out;
}

describe("a report on the golfer's own marks", () => {
  it("recalculates from the exact marks, not the nearest sample", () => {
    const auto = buildSwingReport(clip(), 1, "dtl");
    const mine = buildSwingReport(clip(), 1, "dtl", {
      takeaway: 605,
      top: 1505,
      impact: 1805,
    });
    if (!auto.ok || !mine.ok) throw new Error("fixture");
    expect(mine.report.tempoRatio).toBeCloseTo(3);
    expect(mine.report.phases.topTMs).toBe(1505);
    expect(mine.report.phases.addressTMs).toBeLessThanOrEqual(605);
    expect(mine.report.tempoRatio).not.toBe(auto.report.tempoRatio);
  });

  it("finds pre-impact and times the hands at the top", () => {
    const r = buildSwingReport(clip(), 1, "dtl", {
      takeaway: 600,
      top: 1500,
      impact: 1800,
    });
    if (!r.ok) throw new Error("fixture");
    // Three quarters of the drop at u^2 = 0.75: 1760 ms, give or take a frame.
    expect(r.report.preImpactTMs ?? 0).toBeGreaterThan(1740);
    expect(r.report.preImpactTMs ?? 0).toBeLessThan(1780);
    // Radius 0.016: 36 ms of backswing plus 58 ms of downswing, less up to a
    // frame at each end.
    expect(r.report.timeAtTopMs ?? 0).toBeGreaterThan(60);
    expect(r.report.timeAtTopMs ?? 0).toBeLessThanOrEqual(94);
  });

  it("rescues a clip where no swing was found, but not an empty one", () => {
    const still = clip().map((f) => ({ ...f, frame: golfer() }));
    expect(buildSwingReport(still, 1, "dtl").ok).toBe(false);
    expect(buildSwingReport(still, 1, "dtl", MARKS).ok).toBe(true);
    expect(buildSwingReport([], 1, "dtl", MARKS).ok).toBe(false);
  });

  it("keeps untrusted numbers away from the tips", () => {
    const built = buildSwingReport(clip(), 1, "dtl");
    if (!built.ok) throw new Error("fixture");
    const issue = (affects: "all" | "posture" | "tempo") => ({
      id: "hidden-joints" as const,
      message: "",
      affects,
    });
    expect(trustedReport(built.report, [])).toEqual(built.report);
    expect(trustedReport(built.report, [issue("all")])).toBeNull();
    const posture = trustedReport(built.report, [issue("posture")]);
    expect(posture?.spineChangeDeg).toBeNull();
    expect(posture?.tempoRatio).toBe(built.report.tempoRatio);
    expect(
      trustedReport(built.report, [issue("tempo")])?.tempoRatio,
    ).toBeNull();
  });
});
