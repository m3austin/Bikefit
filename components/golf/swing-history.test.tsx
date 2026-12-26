import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SwingHistory } from "@/components/golf/swing-history";
import { ToastProvider } from "@/components/toast-provider";
import { eraseAll, listAnalyses, saveAnalysis } from "@/lib/db";

const row = (variant: string, value: number, rough = false) => ({
  sport: "golf",
  variant,
  rough,
  overall: 7,
  metrics: [
    {
      key: "tempo",
      label: "Tempo",
      value,
      target: { low: 2.5, high: 3.5, margin: 0.5, unit: "ratio" as const },
      verdict: "in_range" as const,
      score: 9,
    },
  ],
});

const tick = () => new Promise((r) => setTimeout(r, 2));
const show = () =>
  render(
    <ToastProvider>
      <SwingHistory />
    </ToastProvider>,
  );

beforeEach(async () => {
  await eraseAll();
});

describe("SwingHistory", () => {
  it("offers the video page when there is nothing saved", async () => {
    show();
    expect(
      await screen.findByRole("link", { name: "Analyze a swing" }),
    ).toHaveAttribute("href", "/golf/video");
  });

  it("lists swings, trends only good reads, and filters by view", async () => {
    await saveAnalysis(row("swing-dtl", 2.8));
    await tick();
    await saveAnalysis(row("swing-dtl", 9, true));
    await tick();
    await saveAnalysis(row("swing-dtl", 3.1));
    await saveAnalysis(row("swing-face", 3));
    const user = userEvent.setup();
    show();

    expect(await screen.findByText("Rough read")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Tempo over 2 swings: from 2.8:1 to 3.1:1" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Face on" }));
    expect(screen.queryByText("Rough read")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("saves typed details, rejecting only unreadable numbers", async () => {
    await saveAnalysis(row("swing-dtl", 3));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: /Edit details/ }));
    const club = screen.getByRole("textbox", { name: "Club speed (mph)" });
    await user.type(club, "fast");
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number");
    expect(club).toHaveFocus();

    await user.clear(club);
    await user.type(club, "100");
    await user.type(screen.getByRole("textbox", { name: "Ball speed (mph)" }), "145");
    await user.type(screen.getByRole("textbox", { name: "Attack angle (degrees)" }), "-3.5");
    await user.type(screen.getByRole("textbox", { name: "Club" }), "7 iron");
    await user.click(screen.getByRole("button", { name: "Save details" }));

    expect(await screen.findByText("1.45")).toBeInTheDocument();
    expect(screen.getByText("Club: 7 iron")).toBeInTheDocument();
    expect((await listAnalyses("golf"))[0]?.launch).toEqual({
      clubSpeedMph: 100,
      ballSpeedMph: 145,
      attackDeg: -3.5,
    });

    await user.click(screen.getByRole("button", { name: /Edit details/ }));
    await user.clear(screen.getByRole("textbox", { name: "Ball speed (mph)" }));
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("100 mph")).toBeInTheDocument();
    expect(screen.queryByText("Smash factor")).not.toBeInTheDocument();
  });

  it("deletes after a confirm and restores on Undo", async () => {
    await saveAnalysis(row("swing-dtl", 3));
    const before = await listAnalyses("golf");
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: /^Delete swing from/ }));
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Delete swing" }));
    expect(await screen.findByText("No saved swings yet")).toBeInTheDocument();
    // Radix Toast needs pointer capture, which jsdom lacks, so no pointer events.
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("heading", { name: "Your swings" })).toBeInTheDocument();
    expect(await listAnalyses("golf")).toEqual(before);
  });
});
