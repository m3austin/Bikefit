"use client";

import * as React from "react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SLOW_FACTORS } from "@/lib/sports/golf/clip";

/** Whether the clip plays at real speed. The app guesses from how long the
 * downswing takes; only the golfer knows for sure. */
export function ClipSpeed({
  slow,
  onChange,
}: {
  slow: number;
  onChange: (slow: number) => void;
}) {
  const id = React.useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={id} className="text-sm font-medium text-ink">
          How fast does this clip play?
        </h3>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          We guess this from how long your downswing takes on screen. Change it
          if the swing plays slower than you made it.
        </p>
      </div>
      <ToggleGroup
        type="single"
        value={String(slow)}
        onValueChange={(v) => {
          if (v) onChange(Number(v));
        }}
        aria-labelledby={id}
        className="self-start"
      >
        {SLOW_FACTORS.map((f) => (
          <ToggleGroupItem
            key={f}
            value={String(f)}
            aria-label={f === 1 ? "Real speed" : `${f} times slower`}
            className="min-h-11 px-3"
          >
            {f === 1 ? "Real speed" : `${f}x slower`}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </section>
  );
}
