"use client";

import * as React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";

import type { SwingViewResult } from "@/components/golf/golf-results";
import {
  useClubFrames,
  type ClubCapture,
  type ClubFrame,
  type ClubMarks,
} from "@/components/golf/use-club-frames";
import { Cite } from "@/components/kernel/cite";
import { useConfirmDelete } from "@/components/fit/use-confirm-delete";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useToast } from "@/components/toast-provider";
import type { Point2 } from "@/lib/kernel/geometry";
import { averageColorAt, type PathTap } from "@/lib/kernel/object-path";
import { POSE_CONNECTIONS } from "@/lib/pose-model";
import {
  CLUB_PATH,
  closestReturn,
  compareWayDown,
  finishFrame,
  frameAt,
  guesses,
  isFollowThrough,
  leastSure,
  marksMissing,
  shownPath,
  strikeFrame,
  traceClub,
  type PathRun,
  type WayDown,
} from "@/lib/sports/golf/club-path";
import { cn } from "@/lib/utils";

/*
 * Where the club head went, over the video and as a plain drawing beside it.
 * The app finds the club head itself; when it can't, the golfer taps it in
 * three frames, and at the finish. Playing it draws the line behind the club
 * head as it goes.
 */

const STEPS = ["takeaway", "top", "impact"] as const;
/** Photos need a dark halo under the line, on grass and on sky. */
const HALO = "rgba(0,0,0,0.65)";
const LOUPE_PX = 128;
const LOUPE_ZOOM = 2.5;

/** PLACEHOLDER: playback speeds, as shares of real speed. */
const SPEEDS = { slow: 0.25, real: 1 };
type Speed = keyof typeof SPEEDS;
/** PLACEHOLDER: longest wait between two screen updates that still counts as
 * playing time, so a stall does not skip part of the swing. */
const MAX_TICK_MS = 100;

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));

/** Start hangs below its point and Impact sits above: the club comes back to
 * the ball, so side by side they would print over each other. */
type Label = { text: string; at: Point2; below?: boolean };
const labelY = ({ at, below }: Label, u: number, height: number) =>
  below ? Math.min(height - 4 * u, at.y + 18 * u) : Math.max(11 * u, at.y - 8 * u);
type Removal = { name: string; taps: PathTap[]; auto: boolean };

/** Undo puts taps back without touching any placed since. */
const restoreTaps = (current: PathTap[], taps: readonly PathTap[]) => [
  ...current,
  ...taps.filter((t) => !current.some((c) => c.index === t.index)),
];
/** The parts of the swing differ in width too, not only in color. None of them
 * is the gray of the body or the white of the club, so the trail stands out. */
const LINE_WIDTH = { back: 1.75, down: 3.5, through: 2.5 };
const LINE_STROKE = {
  back: "stroke-warn",
  down: "stroke-accent",
  through: "stroke-trail",
};

/** The box both pictures share; capped in height so a phone can still scroll. */
const boxStyle = ({ width, height }: ClubCapture): React.CSSProperties => ({
  aspectRatio: `${width} / ${height}`,
  width: `min(100%, ${(70 * width) / height}vh)`,
});

/** The captured frame with the path on it, and the way to place a point. */
function ClubPhoto({
  capture,
  frame,
  runs,
  labels,
  dot,
  cross,
  onCross,
  onPlace,
  onPause,
  describedBy,
}: {
  capture: ClubCapture;
  frame: ClubFrame;
  runs: readonly PathRun[];
  labels: readonly Label[];
  dot: Point2 | null;
  cross: Point2 | null;
  onCross: (at: Point2) => void;
  onPlace: (at: Point2) => void;
  /** Set while the swing plays: a press then stops it and places nothing,
   * because the picture under the finger has already moved on. */
  onPause: (() => void) | null;
  describedBy: string;
}) {
  const { width, height } = capture;
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const loupeRef = React.useRef<HTMLCanvasElement | null>(null);
  /** The frame without the path, which can hide the club head. */
  const cleanRef = React.useRef<HTMLCanvasElement | null>(null);
  /** A finger is down: picture position, and where that is on screen. */
  const [press, setPress] = React.useState<{
    at: Point2;
    css: Point2;
    perCss: number;
    cssWidth: number;
  } | null>(null);

  React.useEffect(() => {
    const clean = cleanRef.current ?? document.createElement("canvas");
    clean.width = width;
    clean.height = height;
    clean.getContext("2d")?.putImageData(frame.image, 0, 0);
    cleanRef.current = clean;
  }, [frame, width, height]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.putImageData(frame.image, 0, 0);
    const style = getComputedStyle(canvas);
    const back = style.getPropertyValue("--warn");
    const accent = style.getPropertyValue("--accent");
    const through = style.getPropertyValue("--trail");
    const ink = style.getPropertyValue("--ink");
    const u = Math.max(width, height) / 320;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const stroke = (run: PathRun, color: string, lineWidth: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      for (const p of run.points) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    };
    for (const run of runs) {
      ctx.setLineDash(run.solid ? [] : [4 * u, 5 * u]);
      const lineWidth = LINE_WIDTH[run.phase] * u;
      stroke(run, HALO, lineWidth + 2.5 * u);
      stroke(run, { back, down: accent, through }[run.phase], lineWidth);
    }
    ctx.setLineDash([]);

    ctx.font = `600 ${11 * u}px ui-sans-serif, system-ui, sans-serif`;
    for (const label of labels) {
      const { text, at } = label;
      const x = clamp(at.x + 6 * u, width - ctx.measureText(text).width);
      const y = labelY(label, u, height);
      ctx.strokeStyle = HALO;
      ctx.lineWidth = 3 * u;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = ink;
      ctx.fillText(text, x, y);
    }

    const ring = (at: Point2, arms: number) => {
      for (const [color, lineWidth] of [
        [HALO, 4 * u],
        [ink, 2 * u],
      ] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        ctx.arc(at.x, at.y, 6 * u, 0, Math.PI * 2);
        if (arms > 0) {
          ctx.moveTo(at.x - arms, at.y);
          ctx.lineTo(at.x + arms, at.y);
          ctx.moveTo(at.x, at.y - arms);
          ctx.lineTo(at.x, at.y + arms);
        }
        ctx.stroke();
      }
    };
    if (dot) ring(dot, 0);
    if (cross) ring(cross, 14 * u);
  }, [frame, runs, labels, dot, cross, width, height]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const clean = cleanRef.current;
    const ctx = loupeRef.current?.getContext("2d");
    if (!canvas || !clean || !ctx || !press) return;
    const half = (LOUPE_PX / 2 / LOUPE_ZOOM) * press.perCss;
    const mid = LOUPE_PX / 2;
    ctx.clearRect(0, 0, LOUPE_PX, LOUPE_PX);
    ctx.drawImage(
      clean,
      press.at.x - half,
      press.at.y - half,
      2 * half,
      2 * half,
      0,
      0,
      LOUPE_PX,
      LOUPE_PX,
    );
    ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue("--ink");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mid - 12, mid);
    ctx.lineTo(mid + 12, mid);
    ctx.moveTo(mid, mid - 12);
    ctx.lineTo(mid, mid + 12);
    ctx.stroke();
  }, [press]);

  const locate = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const css = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const perCss = width / rect.width;
    return {
      css,
      perCss,
      cssWidth: rect.width,
      inside:
        css.x >= 0 && css.y >= 0 && css.x <= rect.width && css.y <= rect.height,
      at: {
        x: clamp(css.x * perCss, width - 1),
        y: clamp(css.y * (height / rect.height), height - 1),
      },
    };
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = Math.max(1, Math.round(width / 100)) * (e.shiftKey ? 5 : 1);
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[e.key];
    const placing = e.key === "Enter" || e.key === " ";
    if (!move && !placing) return;
    e.preventDefault();
    if (onPause) return onPause();
    // A held key must not place point after point.
    if (placing && e.repeat) return;
    const from = cross ?? dot ?? { x: width / 2, y: height / 2 };
    if (move) {
      onCross({
        x: clamp(from.x + move[0], width - 1),
        y: clamp(from.y + move[1], height - 1),
      });
    } else if (cross) {
      onPlace(cross);
    } else {
      // Show where the point would go before placing anything.
      onCross(from);
    }
  };

  return (
    // The picture is a dark surface in both themes, so it takes dark tokens.
    <div className="dark mx-auto" style={boxStyle(capture)}>
      <div className="sport-golf relative">
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          tabIndex={0}
          role="application"
          aria-label={`Video frame at ${seconds(frame.tMs)}. Place the club head.`}
          aria-describedby={describedBy}
          className="block h-auto w-full cursor-crosshair touch-none select-none rounded-md"
          onKeyDown={onKeyDown}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            if (onPause) return onPause();
            e.currentTarget.setPointerCapture(e.pointerId);
            setPress(locate(e));
          }}
          onPointerMove={(e) => {
            if (press && e.isPrimary) setPress(locate(e));
          }}
          onPointerUp={(e) => {
            if (!press || !e.isPrimary) return;
            setPress(null);
            // Letting go outside the picture is the way out of a press.
            const { at, inside } = locate(e);
            if (inside) onPlace(at);
          }}
          onPointerCancel={() => setPress(null)}
        />
        <canvas
          ref={loupeRef}
          width={LOUPE_PX}
          height={LOUPE_PX}
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute z-10 rounded-full border-2 border-ink bg-surface",
            !press && "hidden",
          )}
          style={
            press
              ? {
                  width: LOUPE_PX,
                  height: LOUPE_PX,
                  left: clamp(
                    press.css.x - LOUPE_PX / 2,
                    press.cssWidth - LOUPE_PX,
                  ),
                  top: press.css.y - LOUPE_PX * 1.25,
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}

/** The body as a faint stick figure, the club from the hands to its head, and
 * the trail the club head leaves. */
function ClubSketch({
  capture,
  frame,
  runs,
  labels,
  dot,
}: {
  capture: ClubCapture;
  frame: ClubFrame;
  runs: readonly PathRun[];
  labels: readonly Label[];
  dot: Point2 | null;
}) {
  const { width, height } = capture;
  const u = Math.max(width, height) / 320;
  return (
    // Dark in both themes, like the photo beside it, so the trail colors match.
    <div className="dark mx-auto" style={boxStyle(capture)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Drawing of your club path, with your body at ${seconds(frame.tMs)}`}
        className="sport-golf block h-auto w-full rounded-md border border-line bg-surface"
      >
        <g className="stroke-ink-muted opacity-35" strokeWidth={2 * u}>
          {POSE_CONNECTIONS.map(([a, b]) => {
            const p = frame.pose[a];
            const q = frame.pose[b];
            return p && q ? (
              <line key={`${a}-${b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} />
            ) : null;
          })}
        </g>
        {runs.map((run) => (
          <polyline
            key={run.points[0]!.index}
            points={run.points.map((p) => `${p.x},${p.y}`).join(" ")}
            fill="none"
            className={LINE_STROKE[run.phase]}
            strokeWidth={LINE_WIDTH[run.phase] * u}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={run.solid ? undefined : `${4 * u} ${5 * u}`}
          />
        ))}
        {labels.map((label) => (
          <text
            key={label.text}
            x={clamp(label.at.x + 6 * u, width - 40 * u)}
            y={labelY(label, u, height)}
            fontSize={11 * u}
            strokeWidth={3 * u}
            paintOrder="stroke"
            className="fill-ink stroke-surface font-semibold"
          >
            {label.text}
          </text>
        ))}
        {dot && frame.pivot ? (
          <line
            data-part="club"
            x1={frame.pivot.x}
            y1={frame.pivot.y}
            x2={dot.x}
            y2={dot.y}
            className="stroke-ink"
            strokeWidth={2.5 * u}
            strokeLinecap="round"
          />
        ) : null}
        {dot ? <circle cx={dot.x} cy={dot.y} r={5 * u} className="fill-ink" /> : null}
      </svg>
    </div>
  );
}

const WAY_DOWN = {
  outside: {
    title: "Outside",
    text: "The club came down closer to the ball than it went up. Coaches call a large version of this over the top.",
  },
  inside: {
    title: "Inside",
    text: "The club came down further from the ball than it went up.",
  },
  same: {
    title: "About the same",
    text: "The club came down close to the line it went up on.",
  },
  mixed: {
    title: "Mixed",
    text: "The club came down closer to the ball at some heights and further from it at others.",
  },
};

/** Down the line only: which side of the way up the club came down on. */
function WayDownReading({
  wayDown,
  onShow,
}: {
  wayDown: WayDown;
  onShow: (index: number) => void;
}) {
  const { guess } = wayDown.ok ? { guess: null } : wayDown;
  return (
    <div className="flex flex-col items-start gap-2 rounded-md border border-line bg-surface-2 p-3">
      <h4 className="text-sm font-medium text-ink">Way down against way up</h4>
      {wayDown.ok ? (
        <>
          <p className="measurement text-xl font-semibold text-ink">
            {WAY_DOWN[wayDown.side].title}
          </p>
          <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
            {WAY_DOWN[wayDown.side].text}{" "}
            {wayDown.side === "mixed"
              ? null
              : `The middle gap is ${Math.abs(wayDown.gap).toFixed(2)} torso lengths. `}
            Where the camera stands changes this, so compare swings filmed from
            the same spot.
          </p>
          <Cite id="martin-2026" />
        </>
      ) : (
        <>
          <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
            {wayDown.why === "hips"
              ? "Not readable: we can't tell which side the ball is on. Film from behind your hands, with your hips and the club head clear at takeaway."
              : guess
                ? "Not readable yet. It needs solid points, not guesses, on the way up and the way down. Tap the club head in the least sure frame that matters here."
                : "Not readable yet. The path has to run from takeaway, over the top and down to impact. Check those three points."}
          </p>
          {guess ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => onShow(guess.index)}
            >
              Go to {seconds(guess.tMs)}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

function ClubTracer({
  capture,
  downTheLine,
  slow,
  marks,
  setMark,
  readAgain,
  takeFocus,
}: {
  capture: ClubCapture;
  downTheLine: boolean;
  slow: number;
  marks: ClubMarks;
  setMark: SwingViewResult["setMark"];
  readAgain: () => void;
  /** The golfer pressed something to get here, and it is gone now. */
  takeFocus: boolean;
}) {
  const { frames, bodyScale, found } = capture;
  /** Whether the path rests on points the app found itself. */
  const [auto, setAuto] = React.useState(found !== null);
  const [taps, setTaps] = React.useState<PathTap[]>(found ?? []);
  const drawn = auto || taps.length >= STEPS.length;
  const [index, setIndex] = React.useState<number | null>(null);
  const [cross, setCross] = React.useState<Point2 | null>(null);
  const [message, setMessage] = React.useState("");
  const [playing, setPlaying] = React.useState(false);
  const [speed, setSpeed] = React.useState<Speed>("slow");
  /** Where playback is, in video time. */
  const clock = React.useRef(0);
  const hintId = React.useId();
  const { toast } = useToast();
  const promptRef = React.useRef<HTMLParagraphElement | null>(null);
  /** Bumped when the button just pressed goes away. */
  const [focusLost, setFocusLost] = React.useState(0);

  // The pressed button is gone, so focus would fall to the page. This also
  // reads the prompt out when the frames are ready.
  React.useEffect(() => {
    if (focusLost === 0 && !takeFocus) return;
    const id = requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        promptRef.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(id);
  }, [focusLost, takeFocus]);

  const markAt = STEPS.map((id) => frameAt(frames, marks[id]));
  const current = index ?? markAt[0]!;
  const frame = frames[current]!;
  const path = React.useMemo(
    () => (drawn ? traceClub(frames, taps, bodyScale, slow) : []),
    [frames, taps, drawn, bodyScale, slow],
  );
  // The whole path, not only what is drawn: when the impact mark is early, the
  // return comes after the last tap. Only just past impact, though: after the
  // finish the golfer lowers the club again.
  const home = closestReturn(
    path,
    marks.takeaway,
    marks.top,
    marks.impact + CLUB_PATH.padMs * slow,
    bodyScale,
  );
  const suggestion =
    home &&
    home.index !== markAt[2] &&
    Math.abs(home.tMs - marks.impact) > CLUB_PATH.impactGapMs * slow
      ? home
      : null;
  /** Drawn where the club came back to the ball; the mark itself only moves
   * when the golfer says so. */
  const strikeMs = suggestion?.tMs ?? marks.impact;
  const { points, runs } = React.useMemo(
    () => shownPath(path, marks.top, strikeMs),
    [path, marks.top, strikeMs],
  );
  const topAt = markAt[1]!;
  const impactAt = suggestion?.index ?? markAt[2]!;
  const finishAt = finishFrame(frames, strikeMs, slow);
  const lastPoint = points[points.length - 1];
  const finished =
    lastPoint !== undefined &&
    isFollowThrough(lastPoint.tMs, strikeMs, slow);
  /** Playing, the line ends at the frame on screen; otherwise it is whole. */
  const drawnTo = playing ? current : Infinity;
  const drawnRuns = React.useMemo(
    () =>
      drawnTo === Infinity
        ? runs
        : runs
            .map((r) => ({
              ...r,
              points: r.points.filter((p) => p.index <= drawnTo),
            }))
            .filter((r) => r.points.length > 1),
    [runs, drawnTo],
  );
  const labels = React.useMemo(() => {
    const at = (index: number) =>
      index <= drawnTo ? points.find((p) => p.index === index) : undefined;
    const start = points[0];
    const top = at(topAt);
    const impact = at(impactAt);
    const found: Label[] = [];
    if (start) found.push({ text: "Start", at: start, below: true });
    if (top) found.push({ text: "Top", at: top });
    if (impact) found.push({ text: "Impact", at: impact });
    const finish = finished ? at(lastPoint.index) : undefined;
    if (finish) found.push({ text: "Finish", at: finish });
    return found;
  }, [points, topAt, impactAt, finished, lastPoint, drawnTo]);

  const firstAt = points[0]?.index ?? 0;
  const endAt = lastPoint?.index ?? 0;
  const endMs = frames[endAt]!.fromMs;
  React.useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let tick = requestAnimationFrame(function next(now) {
      const passed = Math.min(MAX_TICK_MS, Math.max(0, now - last));
      last = now;
      clock.current += passed * slow * SPEEDS[speed];
      if (clock.current >= endMs) {
        setIndex(endAt);
        setPlaying(false);
        setMessage("The swing reached the end of the path.");
        return;
      }
      setIndex(frameAt(frames, clock.current));
      tick = requestAnimationFrame(next);
    });
    const onHide = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelAnimationFrame(tick);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [playing, speed, slow, frames, endAt, endMs]);

  const tapHere = taps.find((t) => t.index === current);
  const dot = points.find((p) => p.index === current) ?? tapHere ?? null;
  const guessed = guesses(points, marks.takeaway);
  const guessCount = guessed.length;
  const weakest = leastSure(guessed, current) ?? guessed[0];
  const takeawayAt = markAt[0]!;
  const wayDown = React.useMemo(
    () =>
      downTheLine && points.length > 0
        ? compareWayDown(
            points,
            frames,
            { takeaway: takeawayAt, impact: impactAt },
            bodyScale,
          )
        : null,
    [downTheLine, points, frames, takeawayAt, impactAt, bodyScale],
  );

  const step = drawn ? undefined : STEPS[taps.length];
  const askFinish = !auto && !step && !finished && finishAt !== null;
  const stepCount = STEPS.length + (finishAt === null ? 0 : 1);

  const { confirm, dialog } = useConfirmDelete<Removal>({
    getName: (r) => r.name,
    remove: (r) => {
      const left = taps.filter((t) => !r.taps.includes(t));
      setTaps(left);
      setCross(null);
      if (left.length === 0) {
        setAuto(false);
        setIndex(null);
      }
      setFocusLost((n) => n + 1);
    },
    restore: (r) => {
      setAuto(r.auto);
      setTaps((now) => restoreTaps(now, r.taps));
    },
    noun: "it",
  });

  const goTo = (i: number) => {
    setPlaying(false);
    setIndex(clamp(i, frames.length - 1));
    setCross(null);
  };

  const playPause = () => {
    if (playing) {
      setPlaying(false);
      setMessage(`Paused at ${seconds(frame.tMs)}.`);
      return;
    }
    const from = current < firstAt || current >= endAt ? firstAt : current;
    clock.current = frames[from]!.fromMs;
    setCross(null);
    setIndex(from);
    setPlaying(true);
    setMessage(
      speed === "slow"
        ? "Playing at a quarter of real speed."
        : "Playing at real speed.",
    );
  };

  const place = (at: Point2) => {
    const color = averageColorAt(frame.image, at, bodyScale);
    const others = taps.filter((t) => t.index !== current);
    const next = [...others, { index: current, x: at.x, y: at.y, color }];
    setTaps(next);
    if (drawn) {
      // A stray touch on the picture is easy, so a correction can be undone.
      toast({
        title: `${tapHere ? "Moved" : "Added"} the point at ${seconds(frame.tMs)}`,
        action: {
          label: "Undo",
          onClick: () =>
            setTaps((now) => [
              ...now.filter((t) => t.index !== current),
              ...(tapHere ? [tapHere] : []),
            ]),
        },
        durationMs: 10000,
      });
    }
    const upNext = drawn ? undefined : STEPS[next.length];
    // The third tap draws the path, and the finish is where it can go on to.
    const onToFinish = !drawn && next.length === 3 && finishAt !== null;
    // The mark can be a frame or two off, and there the club is far from the
    // ball, so offer the frame where it passes the first tap.
    const strike =
      upNext === "impact"
        ? strikeFrame(frames, next[0]!, marks.impact, bodyScale, slow)
        : null;
    goTo(
      upNext
        ? (strike ?? markAt[next.length]!)
        : onToFinish
          ? finishAt
          : current,
    );
    setMessage(
      `Club head placed at ${seconds(frame.tMs)}. ${
        upNext
          ? `Now the ${upNext}.`
          : onToFinish
            ? "Path drawn. Now the finish."
            : "Path drawn."
      }`,
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p
          ref={promptRef}
          tabIndex={-1}
          className="text-sm font-medium text-ink focus:outline-none"
        >
          {step
            ? `Tap the club head. ${taps.length + 1} of ${stepCount}: ${step}`
            : askFinish
              ? `Tap the club head. ${stepCount} of ${stepCount}: finish`
              : auto
                ? "We found your club head. If the line leaves it, tap the club head in that frame."
                : "Tap the club head in any frame to correct the path."}
        </p>
        {step && !found ? (
          <p className="text-sm leading-relaxed text-ink">
            We couldn&apos;t tell your club head apart in this clip, so show us
            where it is and we&apos;ll follow it from there.
          </p>
        ) : null}
        <p id={hintId} className="text-xs leading-relaxed text-ink-muted">
          {step === "impact"
            ? "Step to where the club meets the ball, then tap the club itself, not its shadow. "
            : step
              ? "Tap the club itself, not its shadow. If the club head is hidden or out of the picture, step a frame either way. "
              : askFinish
                ? "Step to where the club stops going round, then tap it. Skip this and the path ends at impact. "
                : ""}
          <span className="max-sm:hidden">
            With a keyboard, move the crosshair with the arrow keys (Shift for
            bigger steps) and press Enter or Space to place it.
          </span>
        </p>
      </div>

      {marksMissing(frames, marks, slow) ? (
        <div
          role="note"
          className="flex flex-col items-start gap-2 rounded-md border border-line bg-surface-2 p-3"
        >
          <p className="text-sm leading-relaxed text-ink">
            Your marks have moved outside the frames read for this trace. Read
            them again to cover the whole swing. This clears any points you
            placed.
          </p>
          <Button type="button" variant="outline" onClick={readAgain}>
            Read the frames again
          </Button>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
        <div className="flex flex-col gap-3">
          <ClubPhoto
            capture={capture}
            frame={frame}
            runs={drawnRuns}
            labels={labels}
            dot={dot}
            cross={cross}
            onCross={setCross}
            onPlace={place}
            onPause={playing ? playPause : null}
            describedBy={hintId}
          />
          {points.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={playPause}>
                {playing ? <Pause /> : <Play />}
                {playing ? "Pause" : "Play swing"}
              </Button>
              <ToggleGroup
                type="single"
                aria-label="Playback speed"
                value={speed}
                onValueChange={(v) => {
                  if (v === "slow" || v === "real") setSpeed(v);
                }}
              >
                <ToggleGroupItem value="slow" className="min-h-11">
                  Slow
                </ToggleGroupItem>
                <ToggleGroupItem value="real" className="min-h-11">
                  Real speed
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          ) : null}
        </div>
        <ClubSketch
          capture={capture}
          frame={frame}
          runs={drawnRuns}
          labels={labels}
          dot={dot}
        />
      </div>

      <p role="status" className="sr-only">
        {message}
      </p>

      <Slider
        aria-label="Frame"
        aria-valuetext={seconds(frame.tMs)}
        className="py-5"
        min={0}
        max={frames.length - 1}
        step={1}
        value={[current]}
        onValueChange={([next]) => {
          if (next !== undefined) goTo(next);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => goTo(current - 1)}>
          <ChevronLeft />
          Step back
        </Button>
        <Button type="button" variant="outline" onClick={() => goTo(current + 1)}>
          Step forward
          <ChevronRight />
        </Button>
        <span className="measurement text-sm text-ink-muted">
          Now at {seconds(frame.tMs)}
        </span>
      </div>
      {step ? null : (
        <div role="group" aria-label="Jump to" className="flex flex-wrap gap-2">
          {[
            { id: STEPS[0], at: takeawayAt },
            { id: STEPS[1], at: topAt },
            { id: STEPS[2], at: impactAt },
            ...(finishAt === null
              ? []
              : [{ id: "finish", at: finished ? endAt : finishAt }]),
          ].map(({ id, at }) => (
            <Button
              key={id}
              type="button"
              variant="outline"
              className="capitalize"
              onClick={() => goTo(at)}
            >
              {id}
            </Button>
          ))}
        </div>
      )}

      {weakest ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => goTo(weakest.index)}>
            Go to the least sure frame
          </Button>
          <p className="text-sm text-ink-muted">
            {guessCount === 1
              ? "1 point in the swing is a guess."
              : `${guessCount} points in the swing are guesses.`}
          </p>
        </div>
      ) : null}

      {suggestion ? (
        <div
          role="note"
          className="flex flex-col items-start gap-2 rounded-md border border-line bg-surface-2 p-3"
        >
          <p className="text-sm leading-relaxed text-ink">
            Your club head comes closest to where it started at{" "}
            {seconds(suggestion.tMs)}. Your impact mark is at{" "}
            {seconds(marks.impact)}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => goTo(suggestion.index)}
            >
              Show that frame
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setMark("impact", suggestion.tMs);
                setFocusLost((n) => n + 1);
              }}
            >
              Move impact to {seconds(suggestion.tMs)}
            </Button>
          </div>
        </div>
      ) : null}

      {wayDown ? <WayDownReading wayDown={wayDown} onShow={goTo} /> : null}

      <div className="flex flex-wrap gap-2">
        {tapHere &&
        !playing &&
        (auto
          ? !found?.some((t) => t.index === current)
          : taps.length > STEPS.length) ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              confirm({
                name: `the point at ${seconds(frame.tMs)}`,
                taps: [tapHere],
                auto,
              })
            }
          >
            <Trash2 />
            Remove this point
          </Button>
        ) : null}
        {taps.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              confirm({ name: "your club trace", taps, auto })
            }
          >
            <RotateCcw />
            Start over
          </Button>
        ) : null}
      </div>

      {dialog}

      {points.length > 0 ? (
        <div className="flex flex-col gap-1">
          <div className="dark self-start">
            <p className="sport-golf flex flex-wrap items-center gap-x-4 gap-y-1 rounded-sm bg-surface px-3 py-2 text-xs text-ink">
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="h-0.5 w-6 rounded-full bg-warn" />
                Backswing
              </span>
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className="h-1 w-6 rounded-full bg-accent" />
                Downswing
              </span>
              {finished ? (
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-0.5 w-6 rounded-full bg-trail" />
                  Follow-through
                </span>
              ) : null}
            </p>
          </div>
          <p className="text-sm text-ink-muted">
            Solid means fairly sure, dashed is a guess. Check it against the
            picture.
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function ClubPathPanel({
  name,
  result,
}: {
  name: string;
  result: SwingViewResult;
}) {
  const p = result.report.phases;
  const marks = {
    takeaway: p.takeawayTMs,
    top: p.topTMs,
    impact: p.impactTMs,
  };
  const { state, start, cancel } = useClubFrames(
    result.url,
    result.frames,
    result.aspect,
    result.slow,
    marks,
  );
  const [asked, setAsked] = React.useState(false);
  const titleId = React.useId();
  const restart = () => {
    setAsked(true);
    start();
  };
  const progress =
    state.status === "capturing" ? Math.round(state.progress * 100) : 0;

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <p className="text-xs uppercase tracking-wide text-ink-muted">{name}</p>
        <h3 id={titleId} className="text-sm font-medium text-ink">
          Your club&apos;s path
        </h3>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          This is where the club head was on screen. One camera can&apos;t
          measure club path in degrees, speed or clubface.
        </p>
      </div>

      {state.status === "idle" ? (
        <>
          <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
            You stopped this before your club was found.
          </p>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={restart}
          >
            Find my club
          </Button>
        </>
      ) : null}

      {state.status === "capturing" ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-ink">Following your club through the swing.</p>
          <div
            role="progressbar"
            aria-label="Reading your swing frames"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-surface-2"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
          <Button type="button" variant="outline" onClick={cancel}>
            <X />
            Cancel
          </Button>
        </div>
      ) : null}

      {state.status === "failed" ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-sm text-ink">
            We couldn&apos;t read the frames for this swing.
          </p>
          <Button type="button" variant="outline" onClick={restart}>
            Try again
          </Button>
        </div>
      ) : null}

      {state.status === "ready" ? (
        <ClubTracer
          capture={state.capture}
          downTheLine={result.report.view === "dtl"}
          slow={result.slow}
          marks={marks}
          setMark={result.setMark}
          readAgain={restart}
          takeFocus={asked}
        />
      ) : null}
    </section>
  );
}
