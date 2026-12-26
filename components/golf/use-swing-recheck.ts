"use client";

import * as React from "react";

import { seekTo } from "@/components/kernel/seek-to";
import { createStillPoseLandmarker } from "@/lib/pose-landmarker";
import type { PoseFrame } from "@/lib/pose-model";
import type { MarkId, SwingMarks } from "@/lib/sports/golf/biomechanics";
import {
  SWING_CHECKS,
  type MarkDetections,
  type SwingRecheck,
} from "@/lib/sports/golf/swing-check";

/*
 * A second, independent look at the three marks: decode the exact frame at
 * each mark and its neighbours off a private hidden video, and read each one
 * from scratch. Local only, like the main pass: the video is an object URL
 * and never leaves the device.
 */

const LOAD_TIMEOUT_MS = 10_000;
const SEEK_TIMEOUT_MS = 3_000;

export type RecheckState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "failed" }
  | { status: "done"; recheck: SwingRecheck };

export function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const timer = window.setTimeout(
      () => reject(new Error("video load timed out")),
      LOAD_TIMEOUT_MS,
    );
    video.addEventListener(
      "loadeddata",
      () => {
        window.clearTimeout(timer);
        resolve(video);
      },
      { once: true },
    );
    video.addEventListener(
      "error",
      () => {
        window.clearTimeout(timer);
        reject(new Error("video could not be decoded"));
      },
      { once: true },
    );
    video.src = url;
  });
}

/** Null when cancelled; throws when the frames could not be read. */
async function recheckMarks(
  url: string,
  marks: SwingMarks,
  slow: number,
  cancelled: () => boolean,
): Promise<SwingRecheck | null> {
  const video = await loadVideo(url);
  try {
    if (cancelled()) return null;
    const landmarker = await createStillPoseLandmarker();
    try {
      const read = async (tMs: number): Promise<PoseFrame[]> => {
        await seekTo(video, tMs / 1000, SEEK_TIMEOUT_MS);
        if (cancelled()) return [];
        // Never read a stale frame as if it were this one.
        if (video.seeking) throw new Error("frame did not decode");
        return landmarker.detect(video).landmarks;
      };
      const readMark = async (id: MarkId): Promise<MarkDetections> => {
        const at = await read(marks[id]);
        const nearby: PoseFrame[][] = [];
        const nearbyMs = SWING_CHECKS.nearbyMs * slow;
        for (const offset of [-nearbyMs, nearbyMs]) {
          const t = marks[id] + offset;
          if (cancelled() || t < 0 || t > video.duration * 1000) continue;
          nearby.push(await read(t));
        }
        return { at, nearby };
      };
      const recheck: SwingRecheck = {
        takeaway: await readMark("takeaway"),
        top: await readMark("top"),
        impact: await readMark("impact"),
      };
      return cancelled() ? null : recheck;
    } finally {
      landmarker.close();
    }
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

export function useSwingRecheck(
  url: string | undefined,
  marks: SwingMarks | null,
  slow: number,
): RecheckState {
  const key =
    url && marks
      ? `${url}|${marks.takeaway}|${marks.top}|${marks.impact}|${slow}`
      : null;
  const [result, setResult] = React.useState<{
    key: string;
    state: RecheckState;
  } | null>(null);

  React.useEffect(() => {
    if (!key || !url || !marks) return;
    let stop = false;
    recheckMarks(url, marks, slow, () => stop)
      .then((recheck) => {
        if (!stop && recheck) {
          setResult({ key, state: { status: "done", recheck } });
        }
      })
      .catch(() => {
        if (!stop) setResult({ key, state: { status: "failed" } });
      });
    return () => {
      stop = true;
    };
    // key carries url, every mark and slow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!key) return { status: "idle" };
  return result?.key === key ? result.state : { status: "running" };
}
