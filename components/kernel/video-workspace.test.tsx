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

  it("offers trimming before the marks when a pass fails, after them when it works", async () => {
    const trimFirst = async (outcome: AnalyzeOutcome) => {
      const view = show({
        autoStart: true,
        analyze: () => outcome,
        renderControls: () => <p>marks</p>,
      });
      await settle();
      const text = view.container.textContent ?? "";
      expect(text).toContain("marks");
      expect(text).toContain("Trim to the movement");
      view.unmount();
      return text.indexOf("Trim to the movement") < text.indexOf("marks");
    };
    expect(await trimFirst({ ok: false, reason: "No swing found." })).toBe(true);
    expect(await trimFirst({ ok: true })).toBe(false);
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
