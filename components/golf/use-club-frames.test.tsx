import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { useClubFrames } from "@/components/golf/use-club-frames";

const loadVideo = vi.hoisted(() => vi.fn());
vi.mock("@/components/golf/use-swing-recheck", () => ({ loadVideo }));

const MARKS = { takeaway: 100, top: 400, impact: 600 };
const setup = () =>
  renderHook(() => useClubFrames("blob:swing", [], 1, 1, MARKS), {
    wrapper: StrictMode,
  });

beforeEach(() => {
  loadVideo.mockReset();
});

it("starts by itself, says when it fails, and can try again", async () => {
  loadVideo.mockRejectedValue(new Error("no video"));
  const { result } = setup();
  expect(result.current.state.status).toBe("capturing");
  await waitFor(() => expect(result.current.state.status).toBe("failed"));
  expect(loadVideo).toHaveBeenCalledWith("blob:swing");

  const before = loadVideo.mock.calls.length;
  act(() => result.current.start());
  expect(result.current.state.status).toBe("capturing");
  await waitFor(() => expect(result.current.state.status).toBe("failed"));
  expect(loadVideo.mock.calls.length).toBe(before + 1);
});

it("stays stopped after a cancel", async () => {
  loadVideo.mockRejectedValue(new Error("no video"));
  const { result } = setup();
  act(() => result.current.cancel());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(result.current.state.status).toBe("idle");
});
