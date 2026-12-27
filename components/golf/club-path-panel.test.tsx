import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ClubPathPanel } from "@/components/golf/club-path-panel";
import type { SwingViewResult } from "@/components/golf/golf-results";
import type { ClubCapture, ClubFramesState } from "@/components/golf/use-club-frames";
import { ToastProvider } from "@/components/toast-provider";
import type { Point2 } from "@/lib/kernel/geometry";
import { LANDMARK } from "@/lib/pose-model";

const hook = vi.hoisted(() => ({
  state: { status: "idle" } as ClubFramesState,
  start: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@/components/golf/use-club-frames", () => ({
  useClubFrames: () => hook,
}));

const WIDTH = 320;
const HEIGHT = 240;

type Spot = readonly [number, number];
/** Frames every 100 ms; the club head climbs a straight line. */
const LINE: readonly Spot[] = Array.from({ length: 8 }, (_, i) => [40 + 30 * i, 200 - 15 * i]);
/** Out to the top and back to where it started on the last frame. */
const THERE_AND_BACK: readonly Spot[] = [
  [40, 200],
  [40, 200],
  [90, 170],
  [140, 140],
  [190, 110],
  [130, 140],
  [75, 180],
  [40, 200],
];
const MARKS = { takeaway: 100, top: 400, impact: 600 };

function capture(
  spots: readonly Spot[],
  found: readonly number[] | null = null,
): ClubCapture {
  // jsdom has no ImageData, and only these three fields are read.
  const image = {
    width: WIDTH,
    height: HEIGHT,
    data: new Uint8ClampedArray(WIDTH * HEIGHT * 4),
  } as unknown as ImageData;
  return {
    width: WIDTH,
    height: HEIGHT,
    bodyScale: 50,
    found:
      found?.map((index) => {
        const [x, y] = spots[index]!;
        return { index, x, y, color: [0, 0, 0] };
      }) ?? null,
    frames: spots.map(([x, y], i) => ({
      tMs: i * 100,
      fromMs: i * 100,
      image,
      pose: [],
      pivot: { x: 160, y: 120 },
      candidates: [
        { x, y, motion: 10, color: [0, 0, 0], beyond: 0 },
        { x: 290, y: 20, motion: 4, color: [200, 200, 200], beyond: 0 },
      ],
    })),
  };
}

const ready = (spots: readonly Spot[] = LINE) => {
  hook.state = { status: "ready", capture: capture(spots) };
};

let camera: "dtl" | "face" = "face";

function view(marks: typeof MARKS, setMark: SwingViewResult["setMark"]) {
  const result = {
    url: "blob:swing",
    frames: [],
    aspect: WIDTH / HEIGHT,
    slow: 1,
    report: {
      view: camera,
      phases: { takeawayTMs: marks.takeaway, topTMs: marks.top, impactTMs: marks.impact },
    },
    setMark,
  } as unknown as SwingViewResult;
  return (
    <ToastProvider>
      <ClubPathPanel name="Down the line" result={result} />
    </ToastProvider>
  );
}

function setup(marks = MARKS) {
  const setMark = vi.fn();
  const user = userEvent.setup();
  const rendered = render(view(marks, setMark));
  return {
    user,
    setMark,
    setMarks: (next: typeof MARKS) => rendered.rerender(view(next, setMark)),
  };
}

const photo = () => screen.getByRole("application", { name: /place the club head/i });
const sketch = () => screen.getByRole("img", { name: /drawing of your club path/i });
const prompt = () => screen.getByText(/^Tap the club head/);
const press = ([x, y]: Spot) =>
  fireEvent.pointerDown(photo(), { isPrimary: true, button: 0, pointerId: 1, clientX: x, clientY: y });
const release = ([x, y]: Spot) =>
  fireEvent.pointerUp(photo(), { isPrimary: true, button: 0, pointerId: 1, clientX: x, clientY: y });
const tap = (at: Spot) => {
  press(at);
  release(at);
};
/** Taps on the takeaway, top, and impact frames, which the panel steps through. */
const tapThree = (spots: readonly Spot[] = LINE) => {
  for (const i of [1, 4, 6]) tap(spots[i]!);
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  camera = "face";
  hook.state = { status: "idle" };
  hook.start.mockReset();
  hook.cancel.mockReset();
  const context = new Proxy(
    { measureText: () => ({ width: 10 }) },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}), set: () => true },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, WIDTH, HEIGHT),
  );
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.releasePointerCapture = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ClubPathPanel before the frames are ready", () => {
  it("offers to look again after a cancel", async () => {
    const { user } = setup();
    await user.click(button("Find my club"));
    expect(hook.start).toHaveBeenCalledOnce();
  });

  it("shows progress and can cancel", async () => {
    hook.state = { status: "capturing", progress: 0.4 };
    const { user } = setup();
    expect(screen.getByRole("progressbar", { name: /reading your swing frames/i })).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
    await user.click(button("Cancel"));
    expect(hook.cancel).toHaveBeenCalledOnce();
  });

  it("offers another try after a failure", async () => {
    hook.state = { status: "failed" };
    const { user } = setup();
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't read the frames/i);
    await user.click(button("Try again"));
    expect(hook.start).toHaveBeenCalledOnce();
  });
});

describe("ClubPathPanel tracing", () => {
  beforeEach(() => ready());

  it("walks through three taps and then shows the path", () => {
    setup();
    expect(prompt()).toHaveTextContent("1 of 3: takeaway");
    expect(screen.queryByText("Backswing")).not.toBeInTheDocument();
    tap(LINE[1]!);
    expect(prompt()).toHaveTextContent("2 of 3: top");
    tap(LINE[4]!);
    expect(prompt()).toHaveTextContent("3 of 3: impact");
    tap(LINE[6]!);
    expect(prompt()).toHaveTextContent("in any frame to correct the path");
    expect(screen.getByText("Backswing")).toBeInTheDocument();
    expect(within(sketch()).getByText("Start")).toBeInTheDocument();
  });

  it("places with the keyboard, once per key press", () => {
    setup();
    const enter = (repeat = false) => fireEvent.keyDown(photo(), { key: "Enter", repeat });
    fireEvent.keyDown(photo(), { key: "ArrowLeft" });
    enter(true);
    expect(prompt()).toHaveTextContent("1 of 3");
    enter();
    expect(prompt()).toHaveTextContent("2 of 3");
    // The first press on a new frame only shows the crosshair.
    enter();
    expect(prompt()).toHaveTextContent("2 of 3");
    enter(true);
    enter(true);
    expect(prompt()).toHaveTextContent("2 of 3");
    enter();
    expect(prompt()).toHaveTextContent("3 of 3");
  });

  it("places nothing when the finger lifts outside the picture", () => {
    setup();
    press(LINE[1]!);
    release([WIDTH + 40, 100]);
    expect(prompt()).toHaveTextContent("1 of 3");
    expect(screen.queryByRole("button", { name: "Start over" })).not.toBeInTheDocument();
  });

  it("undoes a removal without losing a point added since", async () => {
    const { user } = setup();
    tapThree();
    const forward = () => user.click(button("Step forward"));
    const back = () => user.click(button("Step back"));

    await user.click(button("takeaway"));
    await forward();
    tap(LINE[2]!);
    await user.click(button("Remove this point"));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete it" }));
    const deleted = await screen.findByText(/^Deleted the point at 0\.20 s$/, { selector: "li *" });

    await forward();
    tap(LINE[3]!);
    await user.click(
      within(deleted.closest("li")!).getByRole("button", { name: "Undo" }),
    );

    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "0.30 s");
    expect(button("Remove this point")).toBeInTheDocument();
    await back();
    expect(button("Remove this point")).toBeInTheDocument();
  });

  it("asks before starting over and can undo it", async () => {
    const { user } = setup();
    tapThree();
    await user.click(button("Start over"));
    const dialog = screen.getByRole("alertdialog", { name: /delete your club trace/i });
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(prompt()).toHaveTextContent("correct the path");

    await user.click(button("Start over"));
    await user.click(screen.getByRole("button", { name: "Delete it" }));
    expect(prompt()).toHaveTextContent("1 of 3");
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(prompt()).toHaveTextContent("correct the path");
  });

  it("labels Impact only once the path reaches that frame", async () => {
    const { user } = setup();
    tap(LINE[1]!);
    tap(LINE[4]!);
    await user.click(button("Step back"));
    tap(LINE[5]!);
    expect(within(sketch()).getByText("Top")).toBeInTheDocument();
    expect(within(sketch()).queryByText("Impact")).not.toBeInTheDocument();
    await user.click(button("impact"));
    tap(LINE[6]!);
    expect(within(sketch()).getByText("Impact")).toBeInTheDocument();
  });

  it("offers to read the frames again when a mark leaves them", async () => {
    const { user, setMarks } = setup();
    expect(screen.queryByRole("button", { name: "Read the frames again" })).not.toBeInTheDocument();
    const moved = { ...MARKS, impact: 900 };
    setMarks(moved);
    await user.click(button("Read the frames again"));
    expect(hook.start).toHaveBeenCalledOnce();
  });

  it("names the frame slider and reads its value as a time", () => {
    setup();
    const slider = screen.getByRole("slider", { name: "Frame" });
    expect(slider).toHaveAttribute("aria-valuetext", "0.10 s");
    fireEvent.click(button("Step forward"));
    expect(slider).toHaveAttribute("aria-valuetext", "0.20 s");
  });
});

describe("ClubPathPanel with the club found by itself", () => {
  const club = () => sketch().querySelector('[data-part="club"]');
  const found = () => screen.getByText(/^We found your club head/);

  beforeEach(() => {
    hook.state = { status: "ready", capture: capture(LINE, [1, 6]) };
  });

  it("shows the path and the club without a tap, and takes no focus", async () => {
    setup();
    expect(found()).toBeInTheDocument();
    expect(screen.queryByText(/^Tap the club head/)).not.toBeInTheDocument();
    expect(screen.getByText("Downswing")).toBeInTheDocument();
    // From the hands to the club head.
    expect(club()).toHaveAttribute("x1", "160");
    expect(club()).toHaveAttribute("x2", String(LINE[1]![0]));
    fireEvent.click(button("Step forward"));
    expect(club()).toHaveAttribute("x2", String(LINE[2]![0]));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.body).toHaveFocus();
  });

  it("draws the trail in colors the body does not use", () => {
    setup();
    const body = sketch().querySelector("g")!;
    expect(body).toHaveClass("stroke-ink-muted");
    const lines = [...sketch().querySelectorAll("polyline")];
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line).not.toHaveClass("stroke-ink-muted");
  });

  it("takes a correction, which can be removed; a found point is only moved", async () => {
    const { user } = setup();
    expect(screen.queryByRole("button", { name: "Remove this point" })).not.toBeInTheDocument();
    await user.click(button("Step forward"));
    tap([LINE[2]![0], 60]);
    expect(club()).toHaveAttribute("y2", "60");
    await user.click(button("Remove this point"));
    await user.click(button("Delete it"));
    expect(club()).toHaveAttribute("y2", String(LINE[2]![1]));
    expect(found()).toBeInTheDocument();
  });

  it("goes over to taps on Start over, and Undo brings the found path back", async () => {
    const { user } = setup();
    await user.click(button("Start over"));
    await user.click(button("Delete it"));
    expect(prompt()).toHaveTextContent("1 of 3: takeaway");
    expect(screen.queryByText(/couldn't tell your club head apart/)).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(found()).toBeInTheDocument();
  });

  it("asks for taps, and says why, when the club was not found", () => {
    ready();
    setup();
    expect(screen.getByText(/couldn't tell your club head apart/)).toBeInTheDocument();
    expect(prompt()).toHaveTextContent("1 of 3: takeaway");
  });
});

describe("ClubPathPanel impact suggestion", () => {
  it("moves the impact mark only when asked", async () => {
    ready(THERE_AND_BACK);
    const { user, setMark } = setup();
    // The third frame offered is where the club comes back, not the early mark.
    for (const i of [1, 4, 7]) tap(THERE_AND_BACK[i]!);
    const move = button("Move impact to 0.70 s");
    expect(setMark).not.toHaveBeenCalled();
    await user.click(button("Show that frame"));
    expect(setMark).not.toHaveBeenCalled();
    await user.click(move);
    expect(setMark).toHaveBeenCalledExactlyOnceWith("impact", 700);
  });
});

describe("ClubPathPanel way down against way up", () => {
  /** Up on x = 200, over the top, and down nearer the ball. */
  const OUTSIDE: readonly Spot[] = [
    [200, 200],
    [200, 200],
    [200, 120],
    [200, 60],
    [150, 40],
    [240, 80],
    [240, 200],
    [200, 200],
  ];
  const withHips = (hipX: number) => {
    const at: Point2 = { x: hipX, y: 100 };
    const captured = capture(OUTSIDE);
    for (const f of captured.frames) {
      f.pose[LANDMARK.LEFT_HIP] = at;
      f.pose[LANDMARK.RIGHT_HIP] = at;
    }
    hook.state = { status: "ready", capture: captured };
  };

  const heading = () =>
    screen.queryByRole("heading", { name: "Way down against way up" });

  it("shows the side, the size and the source, down the line only", () => {
    withHips(100);
    camera = "dtl";
    setup();
    expect(heading()).not.toBeInTheDocument();
    tapThree(OUTSIDE);
    for (let i = 0; i < 8; i++) {
      fireEvent.click(button("impact"));
      const go = screen.queryByRole("button", { name: /^Go to 0\./ });
      if (!go) break;
      fireEvent.click(go);
      const t = Number(screen.getByRole("slider").getAttribute("aria-valuenow"));
      tap(OUTSIDE[t]!);
    }
    expect(screen.getByText("Outside")).toBeInTheDocument();
    expect(screen.getByText(/0\.80 torso lengths/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Martin, Clark/ })).toBeInTheDocument();
  });

  it("says what is missing when the ball side is not known", () => {
    withHips(200);
    camera = "dtl";
    setup();
    tapThree(OUTSIDE);
    expect(screen.getByText(/can't tell which side the ball is on/)).toBeInTheDocument();
  });

  it("stays out of the face-on view", () => {
    withHips(100);
    setup();
    tapThree(OUTSIDE);
    expect(heading()).not.toBeInTheDocument();
  });
});

describe("ClubPathPanel follow-through and playback", () => {
  /** THERE_AND_BACK, then up and round to the finish 400 ms after impact. */
  const FULL: readonly Spot[] = [
    ...THERE_AND_BACK,
    [90, 130],
    [140, 90],
    [190, 60],
    [230, 90],
  ];
  const FULL_MARKS = { takeaway: 100, top: 400, impact: 700 };
  let remark: (next: typeof MARKS) => void;
  const lines = () => sketch().querySelectorAll("polyline");
  const lastX = () =>
    Number(
      [...lines()].at(-1)!.getAttribute("points")!.split(" ").at(-1)!.split(",")[0],
    );
  const shownAt = () => screen.getByRole("slider").getAttribute("aria-valuetext");
  const run = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  beforeEach(() => {
    ready(FULL);
    vi.useFakeTimers();
    ({ setMarks: remark } = setup(FULL_MARKS));
    for (const i of [1, 4, 7]) tap(FULL[i]!);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for the finish and carries the path on to it", () => {
    expect(prompt()).toHaveTextContent("4 of 4: finish");
    expect(shownAt()).toBe("1.10 s");
    expect(screen.getByText("Backswing")).toBeInTheDocument();
    expect(screen.queryByText("Follow-through")).not.toBeInTheDocument();
    expect(lastX()).toBe(40);

    tap(FULL[11]!);
    expect(prompt()).toHaveTextContent("in any frame to correct the path");
    expect(screen.getByText("Follow-through")).toBeInTheDocument();
    expect(within(sketch()).getByText("Finish")).toBeInTheDocument();
    expect(lastX()).toBe(230);
  });

  it("offers the frame where the club meets the ball when the mark is early", () => {
    fireEvent.click(button("Start over"));
    fireEvent.click(button("Delete it"));
    expect(prompt()).toHaveTextContent("1 of 4: takeaway");
    remark({ ...FULL_MARKS, impact: 600 });
    tap(FULL[1]!);
    tap(FULL[4]!);
    expect(shownAt()).toBe("0.70 s");
    tap(FULL[7]!);
    expect(button("Move impact to 0.70 s")).toBeInTheDocument();
    fireEvent.click(button("impact"));
    expect(shownAt()).toBe("0.70 s");
  });

  it("draws the line behind the club head as it plays, then shows it whole", () => {
    tap(FULL[11]!);
    fireEvent.click(button("Play swing"));
    expect(shownAt()).toBe("0.10 s");
    expect(lines()).toHaveLength(0);

    // A quarter of real speed: 1.3 s of watching is about 0.3 s of swing.
    run(1300);
    expect(shownAt()).toBe("0.40 s");
    expect(lastX()).toBe(190);
    expect(within(sketch()).queryByText("Impact")).not.toBeInTheDocument();

    run(4000);
    expect(button("Play swing")).toBeInTheDocument();
    expect(shownAt()).toBe("1.10 s");
    expect(lastX()).toBe(230);
    expect(within(sketch()).getByText("Impact")).toBeInTheDocument();
  });

  it("plays four times as fast at real speed", () => {
    fireEvent.click(screen.getByRole("radio", { name: "Real speed" }));
    fireEvent.click(button("Play swing"));
    run(330);
    expect(shownAt()).toBe("0.40 s");
  });

  it("stops on a press on the picture without placing a point", () => {
    tap(FULL[11]!);
    fireEvent.click(button("Play swing"));
    run(700);
    tap([300, 10]);
    expect(button("Play swing")).toBeInTheDocument();
    expect(shownAt()).toBe("0.20 s");
    expect(screen.queryByRole("button", { name: "Remove this point" })).not.toBeInTheDocument();
    run(2000);
    expect(shownAt()).toBe("0.20 s");
  });
});
