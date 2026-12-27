import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { GolfVideoAnalysis } from "@/components/golf/golf-video-analysis";

vi.mock("@/components/kernel/video-workspace", () => ({
  VideoWorkspace: () => <p>trim here</p>,
}));
vi.mock("@/components/kernel/use-reduced-motion", () => ({
  usePrefersReducedMotion: () => true,
}));

it.each([
  [0, "Down the line video"],
  [1, "Face on video"],
])("puts the picked view on top, ready to trim (%i)", (slot, name) => {
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: () => "blob:clip",
      revokeObjectURL: () => {},
    }),
  );
  const { container } = render(<GolfVideoAnalysis />);
  const input = container.querySelectorAll('input[type="file"]')[slot]!;
  fireEvent.change(input, {
    target: { files: [new File([], "clip.mp4", { type: "video/mp4" })] },
  });

  const top = screen.getAllByRole("region")[0]!;
  expect(top).toHaveAccessibleName(name);
  expect(top).toHaveTextContent("trim here");
});
