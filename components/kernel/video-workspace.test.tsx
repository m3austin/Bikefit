import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";

import { seekTo } from "@/components/kernel/seek-to";
import {
  VideoWorkspace,
  type AnalyzeOutcome,
} from "@/components/kernel/video-workspace";

vi.mock("@/lib/pose-landmarker", () => ({
  createPoseLandmarker: () =>
    Promise.resolve({
      detect: () => ({ landmarks: [] }),
      close: () => {},
    }),
}));
vi.mock("@/components/kernel/seek-to", () => ({ seekTo: vi.fn() }));

const analyze = vi.fn(() => ({ ok: true }) as const);
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

function show(extra: Partial<React.ComponentProps<typeof VideoWorkspace>>) {
  const view = render(
    <VideoWorkspace
      videoUrl="blob:clip"
      fileName="clip.mp4"
      label="Side"
      analyzeLabel="Analyze"
      analyzeHelper="Reads the clip."
      runningNoun="the clip"
      analyze={analyze}
      onChooseDifferent={() => {}}
      {...extra}
    />,
  );
  const video = view.container.querySelector("video")!;
  Object.defineProperty(video, "duration", { value: 1 });
  fireEvent.loadedMetadata(video);
  return view;
}

describe("VideoWorkspace", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.mocked(seekTo).mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("starts by itself once, and only when asked to", async () => {
    show({});
    await settle();
    expect(seekTo).not.toHaveBeenCalled();

    show({ autoStart: true });
    await settle();
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it.each<AnalyzeOutcome>([{ ok: true }, { ok: false, reason: "No swing." }])(
    "keeps trimming directly under the video after a pass ($ok)",
    async (outcome) => {
      const view = show({ autoStart: true, analyze: () => outcome });
      await settle();
      const player = view.container.querySelector("video")!.parentElement!;
      expect(player.nextElementSibling).toHaveTextContent(
        "Trim to the movement",
      );
    },
  );

  it("keeps the trim slider still when the clip is first trimmed", async () => {
    const view = show({});
    await settle();
    const reset = view.getByLabelText("Reset to full clip");
    expect(reset).toHaveClass("invisible");

    const end = view.getAllByRole("slider")[1]!;
    act(() => end.focus());
    fireEvent.keyDown(end, { key: "PageDown" });
    expect(view.getByLabelText("Reset to full clip")).toBe(reset);
    expect(reset).not.toHaveClass("invisible");

    fireEvent.click(reset);
    expect(reset).toHaveClass("invisible");
  });

  it("reports nothing after it is taken off the page", async () => {
    let release = () => {};
    vi.mocked(seekTo).mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(undefined))),
    );
    const view = show({ autoStart: true });
    await settle();
    expect(seekTo).toHaveBeenCalledTimes(1);

    vi.mocked(seekTo).mockResolvedValue(undefined);
    view.unmount();
    release();
    await settle();
    expect(seekTo).toHaveBeenCalledTimes(1);
    expect(analyze).not.toHaveBeenCalled();
  });
});
