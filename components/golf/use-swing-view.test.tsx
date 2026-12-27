import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { useSwingView } from "@/components/golf/use-swing-view";

it("waits for trimming, unless the golfer asked to read the clip as this view", () => {
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: () => "blob:clip",
      revokeObjectURL: () => {},
    }),
  );
  const { result } = renderHook(() => useSwingView("dtl"));
  const clip = new File([], "clip.mp4");

  act(() => result.current.select(clip));
  expect(result.current.workspace.autoStart).toBe(false);
  act(() => result.current.select(clip, true));
  expect(result.current.workspace.autoStart).toBe(true);
  act(() => result.current.select(clip));
  expect(result.current.workspace.autoStart).toBe(false);
});
