import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SwingCompare } from "@/components/golf/swing-compare";
import type { SwingViewResult } from "@/components/golf/golf-results";

const hook = vi.hoisted(() => ({
  result: null as SwingViewResult | null,
  select: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("@/components/golf/use-swing-view", async () => {
  const React = await import("react");
  return {
    useSwingView: () => {
      const [slot, setSlot] = React.useState<{ file: File; url: string } | null>(
        null,
      );
      const select = React.useCallback((file: File) => {
        hook.select(file);
        setSlot({ file, url: "blob:other" });
      }, []);
      const clear = React.useCallback(() => {
        hook.clear();
        setSlot(null);
      }, []);
      return {
        slot,
        select,
        clear,
        result: slot ? hook.result : null,
        workspace: {},
      };
    },
  };
});

vi.mock("@/components/kernel/video-workspace", () => ({
  VideoWorkspace: ({ fileName }: { fileName: string }) => <p>{fileName}</p>,
}));

function swing(
  url: string,
  marks: [number, number, number],
  slow = 1,
): SwingViewResult {
  const [takeawayTMs, topTMs, impactTMs] = marks;
  return {
    url,
    slow,
    check: null,
    otherView: false,
    confirmView: vi.fn(),
    report: {
      phases: { takeawayTMs, topTMs, impactTMs },
      timeAtTopMs: 100,
      tempoRatio: (topTMs - takeawayTMs) / (impactTMs - topTMs),
      spineChangeDeg: url === "blob:first" ? 6 : 9,
      headDriftPct: 10,
    },
  } as unknown as SwingViewResult;
}

const FIRST = swing("blob:first", [1000, 1900, 2200]);

beforeEach(() => {
  hook.result = swing("blob:other", [2000, 2800, 3200]);
  hook.select.mockReset();
  hook.clear.mockReset();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

async function openAndChoose() {
  const user = userEvent.setup();
  const rendered = render(
    <SwingCompare view="dtl" name="Down the line" first={FIRST} />,
  );
  await user.click(
    screen.getByRole("button", { name: "Compare with another swing" }),
  );
  const input = rendered.container.querySelector('input[type="file"]');
  await user.upload(
    input as HTMLInputElement,
    new File(["x"], "other.mp4", { type: "video/mp4" }),
  );
  return { user, ...rendered };
}

const cells = (label: string) =>
  within(screen.getByRole("rowheader", { name: label }).closest("tr")!)
    .getAllByRole("cell")
    .map((c) => c.textContent);

const times = () =>
  ["This swing", "Other swing"].map(
    (name) => (screen.getByLabelText(name) as HTMLVideoElement).currentTime,
  );

describe("SwingCompare", () => {
  it("is closed until asked, and closing drops the second clip", async () => {
    const { user } = await openAndChoose();
    expect(screen.getByText("other.mp4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close comparison" }));
    expect(screen.queryByText("other.mp4")).not.toBeInTheDocument();
    expect(hook.clear).toHaveBeenCalled();
  });

  it("puts both sets of numbers in the table", async () => {
    await openAndChoose();
    expect(cells("Backswing")).toEqual(["0.90 s", "0.80 s", "+0.10 s"]);
    expect(cells("Downswing")).toEqual(["0.30 s", "0.40 s", "-0.10 s"]);
    expect(cells("Tempo")).toEqual(["3.0:1", "2.0:1", "+1.0"]);
    expect(cells("Spine angle change")).toEqual(["6.0°", "9.0°", "-3.0°"]);
    expect(cells("Head drift")).toEqual(["10.0%", "10.0%", "0.0%"]);
  });

  it("gives real durations and no tempo for a slow clip", async () => {
    hook.result = swing("blob:other", [4000, 7600, 8800], 4);
    await openAndChoose();
    expect(cells("Backswing")).toEqual(["0.90 s", "0.90 s", "0.00 s"]);
    expect(cells("Tempo")).toEqual(["-", "-", "-"]);
    expect(screen.getByText(/Tempo is left out/)).toBeInTheDocument();
  });

  it("jumps each video to its own moment", async () => {
    const { user } = await openAndChoose();
    for (const [name, expected] of [
      ["Top", [1.9, 2.8]],
      ["Impact", [2.2, 3.2]],
      ["Takeaway", [1, 2]],
    ] as const) {
      await user.click(screen.getByRole("button", { name }));
      expect(times()[0]).toBeCloseTo(expected[0]);
      expect(times()[1]).toBeCloseTo(expected[1]);
    }
  });

  it("waits for a seeking video, then catches it up", async () => {
    const { user } = await openAndChoose();
    const other = screen.getByLabelText("Other swing");
    let seeking = true;
    Object.defineProperty(other, "seeking", { get: () => seeking });
    const held = times()[1];
    await user.click(screen.getByRole("button", { name: "Impact" }));
    expect(times()[1]).toBe(held);
    seeking = false;
    fireEvent(other, new Event("seeked"));
    expect(times()[1]).toBeCloseTo(3.2);
  });
});
