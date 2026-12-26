/*
 * GolfFit swing checks: moving the three marks, and deciding whether the
 * frames at those marks are good enough to hang a tip on. Pure math over pose
 * frames; the browser half (decoding the frames again) lives in
 * components/golf/use-swing-recheck.ts.
 *
 * A failed check never blocks anything. The numbers stay on screen; only the
 * tip that depended on them is withheld.
 */

import { medianFilter } from "@/lib/kernel/geometry";
import { LANDMARK, type PoseFrame } from "@/lib/pose-model";
import {
  computeGolfFrameMetrics,
  MARK_IDS,
  SWING_SEGMENTATION,
  type MarkId,
  type SwingMarks,
  type SwingReport,
  type SwingView,
} from "@/lib/sports/golf/biomechanics";

/** PLACEHOLDER: data-quality tunings (unsourced engineering defaults). These
 * only decide whether a reading is trusted, never what a good swing is. */
export const SWING_CHECKS = {
  // PLACEHOLDER: how far either side of a mark the neighbouring frames sit.
  nearbyMs: 33,
  // PLACEHOLDER: visibility a joint needs at a mark and one frame beside it.
  minVisibility: 0.6,
  // PLACEHOLDER: nose-to-ankle height as a fraction of the picture height.
  minSubjectHeight: 0.3,
  // PLACEHOLDER: a second body smaller than this fraction of the golfer is
  // background, not a rival for the tracker (ranges are busy places).
  minRivalFrac: 0.5,
  // PLACEHOLDER: two detections closer than this fraction of the golfer's
  // height are the same person found twice.
  samePersonFrac: 0.25,
  // PLACEHOLDER: posture readings around one mark may span this many degrees.
  maxTiltSpreadDeg: 10,
  // PLACEHOLDER: a downswing longer than this is almost surely slow motion.
  slowMotionDownswingMs: 600,
  // PLACEHOLDER: ankle gap, as a fraction of torso length, for stance width
  // to be a usable ruler.
  minStanceFrac: 0.4,
  // PLACEHOLDER: hip shift under this percent of stance reads as no shift.
  minHipShiftPct: 1,
  // PLACEHOLDER: hip movement toward or away from the ball under this percent
  // of body height reads as none. Standing still read about 1 on a real clip.
  minHipsToBallPct: 2,
  // PLACEHOLDER: hands must hang this percent of body height from the hips to
  // say which side the ball is on.
  minHandReachPct: 5,
};

// --- Marks ---------------------------------------------------------------------

export const MARK_NAME: Record<MarkId, string> = {
  takeaway: "takeaway",
  top: "top",
  impact: "impact",
};

export type PlacedMarks =
  | { ok: true; marks: Partial<SwingMarks> }
  | { ok: false; reason: string };

/** Move one mark, keeping takeaway, top and impact in order. */
export function placeMark(
  marks: Partial<SwingMarks>,
  id: MarkId,
  tMs: number,
): PlacedMarks {
  const at = MARK_IDS.indexOf(id);
  for (const [i, other] of MARK_IDS.entries()) {
    const t = marks[other];
    if (i === at || t === undefined) continue;
    if (i < at && t >= tMs) {
      return {
        ok: false,
        reason: `The ${MARK_NAME[id]} has to come after your ${MARK_NAME[other]} mark. Move the ${MARK_NAME[other]} first if that one is off.`,
      };
    }
    if (i > at && t <= tMs) {
      return {
        ok: false,
        reason: `The ${MARK_NAME[id]} has to come before your ${MARK_NAME[other]} mark. Move the ${MARK_NAME[other]} first if that one is off.`,
      };
    }
  }
  return { ok: true, marks: { ...marks, [id]: tMs } };
}

/** All three marks, or null while any is missing. */
export function completeMarks(marks: Partial<SwingMarks>): SwingMarks | null {
  const { takeaway, top, impact } = marks;
  if (takeaway === undefined || top === undefined || impact === undefined) {
    return null;
  }
  return { takeaway, top, impact };
}

// --- Re-checked frames -----------------------------------------------------------

/** Everyone found at one mark, and in each neighbouring frame. */
export type MarkDetections = { at: PoseFrame[]; nearby: PoseFrame[][] };
export type SwingRecheck = Record<MarkId, MarkDetections>;

export type IssueScope = "all" | "posture" | "tempo";
export type SwingIssue = {
  id:
    | "not-found"
    | "second-person"
    | "small-subject"
    | "hidden-joints"
    | "hands-flat"
    | "slow-motion"
    | "posture-unsteady";
  message: string;
  /** Which tips this one undermines. */
  affects: IssueScope;
};

export type HipShift = {
  /** Unsigned, percent of stance width. */
  pct: number;
  /** As seen on screen; the target's side is the golfer's to say. */
  direction: "left" | "right" | "none";
};

export type HipsToBall = {
  /** Unsigned, percent of body height. */
  pct: number;
  direction: "toward" | "away" | "none";
};

export type SwingCheck = {
  issues: SwingIssue[];
  /** Down the line only. Degrees from vertical. */
  tiltAtTakeawayDeg: number | null;
  tiltNearImpactDeg: number | null;
  /** Near impact minus takeaway: negative means more upright. */
  tiltChangeDeg: number | null;
  /** Face on only. */
  hipShift: HipShift | null;
  /** Down the line only. */
  hipsToBall: HipsToBall | null;
};

const JOINT_GROUPS: ReadonlyArray<{ name: string; points: number[] }> = [
  { name: "head", points: [LANDMARK.NOSE] },
  {
    name: "shoulders",
    points: [LANDMARK.LEFT_SHOULDER, LANDMARK.RIGHT_SHOULDER],
  },
  { name: "hips", points: [LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP] },
  { name: "ankles", points: [LANDMARK.LEFT_ANKLE, LANDMARK.RIGHT_ANKLE] },
];

function pointVisible(frame: PoseFrame, i: number): boolean {
  const lm = frame[i];
  return (
    lm !== undefined &&
    (lm.visibility ?? 0) >= SWING_CHECKS.minVisibility &&
    lm.x >= 0 &&
    lm.x <= 1 &&
    lm.y >= 0 &&
    lm.y <= 1
  );
}

function clearlyVisible(frame: PoseFrame, points: readonly number[]): boolean {
  return points.every((i) => pointVisible(frame, i));
}

/** From behind, one foot passes in front of the other through impact, and no
 * reading in that view needs both. Everything else must show both sides. */
function groupVisible(
  frame: PoseFrame,
  group: (typeof JOINT_GROUPS)[number],
  view: SwingView,
): boolean {
  return view === "dtl" && group.name === "ankles"
    ? group.points.some((i) => pointVisible(frame, i))
    : clearlyVisible(frame, group.points);
}

/** Nose to lower ankle, as a fraction of the picture height. */
function bodyHeight(frame: PoseFrame): number {
  const nose = frame[LANDMARK.NOSE]?.y ?? 0;
  const ankle = Math.max(
    frame[LANDMARK.LEFT_ANKLE]?.y ?? 0,
    frame[LANDMARK.RIGHT_ANKLE]?.y ?? 0,
  );
  return Math.max(0, ankle - nose);
}

function mid(frame: PoseFrame, a: number, b: number, aspect: number) {
  const pa = frame[a];
  const pb = frame[b];
  if (!pa || !pb) return null;
  return { x: ((pa.x + pb.x) / 2) * aspect, y: (pa.y + pb.y) / 2 };
}

const hipMid = (f: PoseFrame, aspect: number) =>
  mid(f, LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP, aspect);
const shoulderMid = (f: PoseFrame, aspect: number) =>
  mid(f, LANDMARK.LEFT_SHOULDER, LANDMARK.RIGHT_SHOULDER, aspect);

/** The golfer is the tallest body in the picture. */
export function mainPose(poses: readonly PoseFrame[]): PoseFrame | null {
  let best: PoseFrame | null = null;
  for (const p of poses) {
    if (p.length > 0 && (!best || bodyHeight(p) > bodyHeight(best))) best = p;
  }
  return best;
}

function hasRival(poses: readonly PoseFrame[], aspect: number): boolean {
  const golfer = mainPose(poses);
  const home = golfer && hipMid(golfer, aspect);
  if (!golfer || !home) return false;
  const height = bodyHeight(golfer);
  return poses.some((p) => {
    const hips = p === golfer ? null : hipMid(p, aspect);
    return (
      hips !== null &&
      bodyHeight(p) >= SWING_CHECKS.minRivalFrac * height &&
      Math.hypot(hips.x - home.x, hips.y - home.y) >
        SWING_CHECKS.samePersonFrac * height
    );
  });
}

/** Torso tilt from vertical in degrees, or null unless both shoulders and
 * both hips are clearly visible (one side alone would shift the midpoint). */
export function torsoTiltDeg(frame: PoseFrame, aspect: number): number | null {
  if (
    !clearlyVisible(frame, [
      LANDMARK.LEFT_SHOULDER,
      LANDMARK.RIGHT_SHOULDER,
      LANDMARK.LEFT_HIP,
      LANDMARK.RIGHT_HIP,
    ])
  ) {
    return null;
  }
  const s = shoulderMid(frame, aspect);
  const h = hipMid(frame, aspect);
  if (!s || !h) return null;
  return (Math.atan2(Math.abs(s.x - h.x), h.y - s.y) * 180) / Math.PI;
}

function median(values: readonly number[]): number | null {
  // The centre of a full-width median window is the median of the series.
  return medianFilter(values, values.length)[Math.floor(values.length / 2)] ?? null;
}

/** The golfer in every readable frame around a mark, the mark first. */
function golferFrames(d: MarkDetections): PoseFrame[] {
  return [d.at, ...d.nearby]
    .map(mainPose)
    .filter((f): f is PoseFrame => f !== null);
}

/** Hip midpoint movement from takeaway to the top, in percent of the ankle
 * gap at takeaway. Null when the feet are too close together to measure by. */
export function measureHipShift(
  recheck: SwingRecheck,
  aspect: number,
): HipShift | null {
  const hipX = (id: MarkId) =>
    median(
      golferFrames(recheck[id])
        .filter((f) =>
          clearlyVisible(f, [LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP]),
        )
        .map((f) => hipMid(f, aspect)?.x)
        .filter((x): x is number => x !== undefined),
    );
  const start = mainPose(recheck.takeaway.at);
  if (
    !start ||
    !clearlyVisible(start, [LANDMARK.LEFT_ANKLE, LANDMARK.RIGHT_ANKLE])
  ) {
    return null;
  }
  const left = start[LANDMARK.LEFT_ANKLE];
  const right = start[LANDMARK.RIGHT_ANKLE];
  const shoulders = shoulderMid(start, aspect);
  const hips = hipMid(start, aspect);
  const from = hipX("takeaway");
  const to = hipX("top");
  if (!left || !right || !shoulders || !hips || from === null || to === null) {
    return null;
  }
  const stance = Math.abs(left.x - right.x) * aspect;
  const torso = Math.hypot(shoulders.x - hips.x, shoulders.y - hips.y);
  if (torso <= 0 || stance < SWING_CHECKS.minStanceFrac * torso) return null;
  const signed = ((to - from) / stance) * 100;
  const pct = Math.abs(signed);
  return {
    pct,
    direction:
      pct < SWING_CHECKS.minHipShiftPct ? "none" : signed > 0 ? "right" : "left",
  };
}

/** Hip movement over the feet from takeaway to impact, in percent of body
 * height. From behind, the ball is on the side the hands hang. */
export function measureHipsToBall(
  recheck: SwingRecheck,
  aspect: number,
): HipsToBall | null {
  const start = mainPose(recheck.takeaway.at);
  const end = mainPose(recheck.impact.at);
  const hips = [LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP];
  if (!start || !end || !clearlyVisible(start, [LANDMARK.NOSE, ...hips])) {
    return null;
  }
  // The same feet at both moments, or a foot coming into view would look like
  // movement.
  const feet = [LANDMARK.LEFT_ANKLE, LANDMARK.RIGHT_ANKLE].filter(
    (i) => pointVisible(start, i) && pointVisible(end, i),
  );
  const hands = [LANDMARK.LEFT_WRIST, LANDMARK.RIGHT_WRIST].filter((i) =>
    pointVisible(start, i),
  );
  if (feet.length === 0 || hands.length === 0) return null;

  const middleX = (f: PoseFrame, points: readonly number[]) =>
    (points.reduce((sum, i) => sum + (f[i]?.x ?? 0), 0) / points.length) *
    aspect;
  const overFeet = (id: MarkId) =>
    median(
      golferFrames(recheck[id])
        .filter((f) => clearlyVisible(f, [...hips, ...feet]))
        .map((f) => middleX(f, hips) - middleX(f, feet)),
    );
  const from = overFeet("takeaway");
  const to = overFeet("impact");
  const height =
    Math.max(...feet.map((i) => start[i]?.y ?? 0)) -
    (start[LANDMARK.NOSE]?.y ?? 0);
  if (from === null || to === null || height <= 0) return null;

  const reach = middleX(start, hands) - middleX(start, hips);
  if (Math.abs(reach) < (SWING_CHECKS.minHandReachPct / 100) * height) {
    return null;
  }
  const signed = (((to - from) * Math.sign(reach)) / height) * 100;
  const pct = Math.abs(signed);
  return {
    pct,
    direction:
      pct < SWING_CHECKS.minHipsToBallPct
        ? "none"
        : signed > 0
          ? "toward"
          : "away",
  };
}

const listWords = (words: readonly string[]): string =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

const atMoment = (id: MarkId): string =>
  id === "top" ? "the top" : MARK_NAME[id];

/** Judge the re-checked frames: what is trustworthy, and what is not. `slow` is
 * how many times slower than life the clip plays. */
export function checkSwing(
  marks: SwingMarks,
  recheck: SwingRecheck,
  aspect: number,
  view: SwingView,
  slow = 1,
): SwingCheck {
  const issues: SwingIssue[] = [];
  const golfer = {
    takeaway: mainPose(recheck.takeaway.at),
    top: mainPose(recheck.top.at),
    impact: mainPose(recheck.impact.at),
  } satisfies Record<MarkId, PoseFrame | null>;

  const missing = MARK_IDS.filter((id) => golfer[id] === null);
  if (missing.length > 0) {
    issues.push({
      id: "not-found",
      affects: "all",
      message: `We couldn't find you at ${listWords(missing.map(atMoment))}. Refilm with your whole body in frame and good light.`,
    });
  }

  if (MARK_IDS.some((id) => hasRival(recheck[id].at, aspect))) {
    issues.push({
      id: "second-person",
      affects: "all",
      message:
        "There is a second person close to the camera, so the tracker may be following the wrong body. Refilm with only you in frame.",
    });
  }

  if (
    golfer.takeaway &&
    bodyHeight(golfer.takeaway) < SWING_CHECKS.minSubjectHeight
  ) {
    issues.push({
      id: "small-subject",
      affects: "all",
      message:
        "You are small in this picture, so tiny tracking errors turn into big numbers. Move the camera closer, keeping your head and feet in frame.",
    });
  }

  // A joint counts when it is clear at the mark AND in a frame beside it.
  const hiddenJoints = new Set<string>();
  const hiddenAt = new Set<MarkId>();
  for (const id of MARK_IDS) {
    const frame = golfer[id];
    if (!frame) continue;
    const nearby = recheck[id].nearby
      .map(mainPose)
      .filter((f): f is PoseFrame => f !== null);
    for (const g of JOINT_GROUPS) {
      if (
        !groupVisible(frame, g, view) ||
        !nearby.some((f) => groupVisible(f, g, view))
      ) {
        hiddenJoints.add(g.name);
        hiddenAt.add(id);
      }
    }
  }
  if (hiddenJoints.size > 0) {
    issues.push({
      id: "hidden-joints",
      affects: "all",
      message: `We couldn't clearly see your ${listWords([...hiddenJoints])} at ${listWords([...hiddenAt].map(atMoment))}. Refilm with your head, hands and feet in frame.`,
    });
  }

  if (golfer.takeaway && golfer.top && golfer.impact) {
    const start = computeGolfFrameMetrics(golfer.takeaway, aspect);
    const top = computeGolfFrameMetrics(golfer.top, aspect);
    const end = computeGolfFrameMetrics(golfer.impact, aspect);
    if (
      start.wristPos &&
      top.wristPos &&
      end.wristPos &&
      start.shoulderMid &&
      start.hipMid
    ) {
      const torso = Math.hypot(
        start.shoulderMid.x - start.hipMid.x,
        start.shoulderMid.y - start.hipMid.y,
      );
      const rise = Math.min(start.wristPos.y, end.wristPos.y) - top.wristPos.y;
      if (rise < SWING_SEGMENTATION.minTopRiseFrac * torso) {
        issues.push({
          id: "hands-flat",
          affects: "all",
          message:
            "Your hands don't rise to the top and come back down between these marks. Check that each mark sits on the right moment of one full swing.",
        });
      }
    }
  }

  if (
    slow > 1 ||
    (marks.impact - marks.top) / slow > SWING_CHECKS.slowMotionDownswingMs
  ) {
    issues.push({
      id: "slow-motion",
      affects: "tempo",
      message:
        "This looks like slow motion. Phones often change speed partway through a slow-motion clip, which throws off tempo. Refilm at normal speed for a tempo tip.",
    });
  }

  let tiltAtTakeawayDeg: number | null = null;
  let tiltNearImpactDeg: number | null = null;
  if (view === "dtl") {
    const tilts = (id: MarkId) =>
      golferFrames(recheck[id])
        .map((f) => torsoTiltDeg(f, aspect))
        .filter((d): d is number => d !== null);
    const atTakeaway = tilts("takeaway");
    const nearImpact = tilts("impact");
    tiltAtTakeawayDeg = median(atTakeaway);
    tiltNearImpactDeg = median(nearImpact);
    const unsteady = [atTakeaway, nearImpact].some(
      (t) =>
        t.length > 0 &&
        Math.max(...t) - Math.min(...t) > SWING_CHECKS.maxTiltSpreadDeg,
    );
    if (unsteady) {
      issues.push({
        id: "posture-unsteady",
        affects: "posture",
        message:
          "Posture readings a split second apart disagree here, usually from motion blur. More light or a steadier camera helps.",
      });
    }
  }

  return {
    issues,
    tiltAtTakeawayDeg,
    tiltNearImpactDeg,
    tiltChangeDeg:
      tiltAtTakeawayDeg !== null && tiltNearImpactDeg !== null
        ? tiltNearImpactDeg - tiltAtTakeawayDeg
        : null,
    hipShift: view === "face" ? measureHipShift(recheck, aspect) : null,
    hipsToBall: view === "dtl" ? measureHipsToBall(recheck, aspect) : null,
  };
}

/** The report with every number an issue undermines removed. Feed this to the
 * rules so a tip never rests on a reading we do not trust; keep showing the
 * full report. */
export function trustedReport(
  report: SwingReport,
  issues: readonly SwingIssue[],
): SwingReport | null {
  if (issues.some((i) => i.affects === "all")) return null;
  const hit = (scope: IssueScope) => issues.some((i) => i.affects === scope);
  return {
    ...report,
    spineChangeDeg: hit("posture") ? null : report.spineChangeDeg,
    tempoRatio: hit("tempo") ? null : report.tempoRatio,
  };
}
