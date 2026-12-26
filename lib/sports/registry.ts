/*
 * The sport registry (SportFits, docs/sportfit/01-Architecture.md): the one
 * list every hub card, route guard, and future directory filter reads.
 * Adding a sport is adding a module folder and one entry here; the kernel
 * never changes for it.
 */

import type { SportModule, SportSlug } from "@/lib/sports/types";

export const SPORTS: readonly SportModule[] = [
  {
    slug: "cycling",
    brand: "BikeFit",
    sport: "cycling",
    accent: "#3DDC97",
    tagline: "Dial in your bike so the miles feel easy.",
    tools: [
      { label: "Quick Fit", href: "/cycling/fit/new" },
      { label: "Video", href: "/cycling/video" },
      { label: "Drills", href: "/cycling/drills" },
    ],
  },
  {
    slug: "golf",
    brand: "GolfFit",
    sport: "golf",
    accent: "#2AB8B8",
    accentClass: "sport-golf",
    tagline: "Your swing, measured. Your excuses, filmed.",
    tools: [
      { label: "Swing video", href: "/golf/video" },
      { label: "Your swings", href: "/golf/progress" },
      { label: "Club fitting", href: "/golf/clubs" },
      { label: "Drills", href: "/golf/drills" },
    ],
  },
  {
    slug: "running",
    brand: "RunFit",
    sport: "running",
    accent: "#FF8A5C",
    accentClass: "sport-running",
    tagline: "Check your stride before your knees do.",
    tools: [
      { label: "Video", href: "/running/video" },
      { label: "Drills", href: "/running/drills" },
    ],
  },
  {
    slug: "lifting",
    brand: "LiftFit",
    sport: "lifting",
    accent: "#E8B34B",
    accentClass: "sport-lifting",
    tagline: "Bench, squat, deadlift, with a second pair of eyes.",
    tools: [
      { label: "Squat", href: "/lifting/squat" },
      { label: "Bench", href: "/lifting/bench" },
      { label: "Deadlift", href: "/lifting/deadlift" },
      { label: "Drills", href: "/lifting/drills" },
    ],
  },
  {
    slug: "swimming",
    brand: "SwimFit",
    sport: "swimming",
    accent: "#4BA3E8",
    accentClass: "sport-swimming",
    tagline: "Front crawl feedback, no coach on the deck required.",
    beta: true,
    tools: [
      { label: "Video", href: "/swimming/video" },
      { label: "Drills", href: "/swimming/drills" },
    ],
  },
];

/** Modules with routes (not coming-soon). */
export const LIVE_SPORTS: readonly SportModule[] = SPORTS.filter(
  (s) => !s.comingSoon,
);

export function getSport(slug: string): SportModule | undefined {
  return SPORTS.find((s) => s.slug === slug);
}

export function getLiveSport(slug: string): SportModule | undefined {
  return LIVE_SPORTS.find((s) => s.slug === slug);
}

export function isSportSlug(slug: string): slug is SportSlug {
  return SPORTS.some((s) => s.slug === slug);
}
