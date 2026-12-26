"use client";

import * as React from "react";
import { Slider as SliderPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

/*
 * Slider primitive (Radix), tokens only. Extra vertical padding on the root
 * widens the effective touch target toward the 44px floor (UX-UI-Design §6)
 * without enlarging the visible track.
 */
function Slider({
  className,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root>) {
  // Radix wants one Thumb per value, so a range slider (two values) renders
  // two handles. Falls back to a single thumb for a plain (one-value) slider.
  const values = Array.isArray(props.value)
    ? props.value
    : Array.isArray(props.defaultValue)
      ? props.defaultValue
      : [0];
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        "relative flex w-full touch-none select-none items-center py-3",
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow rounded-full bg-surface-2">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-accent" />
      </SliderPrimitive.Track>
      {values.map((_, i) => (
        <SliderPrimitive.Thumb
          key={i}
          // The thumb is what takes focus, so it needs the name. Radix names
          // the two ends of a range itself.
          aria-label={values.length === 1 ? props["aria-label"] : undefined}
          aria-valuetext={
            values.length === 1 ? props["aria-valuetext"] : undefined
          }
          className="block size-5 rounded-full border-2 border-accent bg-surface shadow-[var(--shadow-overlay)] transition-colors disabled:pointer-events-none disabled:opacity-50"
        />
      ))}
    </SliderPrimitive.Root>
  );
}

export { Slider };
