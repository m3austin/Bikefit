import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SwingHistory } from "@/components/golf/swing-history";

export const metadata: Metadata = {
  title: "Your swings",
  description:
    "Your saved swing results, kept on this device, with each number followed over time.",
};

// Swing history is a GolfFit tool, like the club fitting page.
export default async function ProgressPage({
  params,
}: {
  params: Promise<{ sport: string }>;
}) {
  const { sport } = await params;
  if (sport !== "golf") notFound();
  return <SwingHistory />;
}
