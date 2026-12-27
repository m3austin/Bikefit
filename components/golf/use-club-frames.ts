"use client";

import * as React from "react";

import { loadVideo } from "@/components/golf/use-swing-recheck";
import { seekTo } from "@/components/kernel/seek-to";
import type { Point2 } from "@/lib/kernel/geometry";
import { poseAt } from "@/lib/kernel/keyframes";
import {
  findCandidates,
  sameImage,
  type PathFrame,
  type PathTap,
} from "@/lib/kernel/object-path";
import type { TimedFrame } from "@/lib/kernel/tracking";
import {
  CLUB_PATH,
  clubStarts,
  clubWindow,
  fineTimes,
  followTimes,
  foundTaps,
  offFeet,
  pickTry,
  pictureRegion,
  pivotOf,
  probeTimes,
  regionPose,
  sampleTimes,
  torsoLength,
  tryStart,
  type ClubTry,
} from "@/lib/sports/golf/club-path";

/*
 * Captures the frames of one swing off a private hidden video as soon as there
 * are results, and looks for the club head in them. Everything stays on the
 * device.
 */

const SEEK_TIMEOUT_MS = 3_000;
/** Share of the progress bar spent reading frames; the rest is the search. */
const READ_SHARE = 0.7;

export type ClubFrame = PathFrame & {
  /** The earliest time this frame was seen on screen. */
  fromMs: number;
  image: ImageData;
  /** Landmarks in picture pixels, null where not visible. */
  pose: (Point2 | null)[];
};

export type ClubCapture = {
  width: number;
  height: number;
  /** Torso length in picture pixels. */
  bodyScale: number;
  frames: ClubFrame[];
  /** Points the path can be drawn from without a tap, or null when the club
   * head could not be told apart. */
  found: PathTap[] | null;
};

export type ClubFramesState =
  | { status: "idle" }
  | { status: "capturing"; progress: number }
  | { status: "failed" }
  | { status: "ready"; capture: ClubCapture };

export type ClubMarks = { takeaway: number; top: number; impact: number };

/** Null when cancelled; throws when the frames could not be read. */
async function captureSwing(
  url: string,
  marks: ClubMarks,
  poses: readonly TimedFrame[],
  aspect: number,
  slow: number,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
): Promise<ClubCapture | null> {
  const video = await loadVideo(url);
  try {
    if (signal.aborted) return null;
    const clipEndMs = video.duration * 1000;
    const window_ = clubWindow(marks, clipEndMs, slow);
    const after = followTimes(window_, marks.impact, clipEndMs, slow);
    const posesUntil = (toMs: number) =>
      poses
        .filter((f) => f.tMs >= window_.fromMs && f.tMs <= toMs)
        .map((f) => f.frame);
    const torsos = posesUntil(window_.toMs)
      .map((pose) => torsoLength(pose, aspect))
      .filter((t): t is number => t !== null)
      .sort((a, b) => a - b);
    const torso = torsos[Math.floor(torsos.length / 2)];
    const region = torso
      ? pictureRegion(posesUntil(after.at(-1) ?? window_.toMs), aspect, torso)
      : null;
    if (!torso || !region) throw new Error("no body in the swing window");

    const sw = region.w * video.videoWidth;
    const sh = region.h * video.videoHeight;
    const scale = Math.min(1, CLUB_PATH.maxSidePx / Math.max(sw, sh));
    const width = Math.round(sw * scale);
    const height = Math.round(sh * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no canvas");

    /** The picture on screen at a time; null when cancelled. */
    const grab = async (tMs: number): Promise<ImageData | null> => {
      await seekTo(video, tMs / 1000, SEEK_TIMEOUT_MS);
      if (signal.aborted) return null;
      // Never read a stale frame as if it were this one.
      if (video.seeking) throw new Error("frame did not decode");
      ctx.drawImage(
        video,
        region.x * video.videoWidth,
        region.y * video.videoHeight,
        sw,
        sh,
        0,
        0,
        width,
        height,
      );
      return ctx.getImageData(0, 0, width, height);
    };

    // Most clips have at most 60 frames a second, and seeking between them
    // would only find the same pictures again.
    let changes = 0;
    let before: ImageData | null = null;
    for (const tMs of probeTimes(marks.impact, slow)) {
      const image = await grab(tMs);
      if (!image) return null;
      if (before && !sameImage(before, image)) changes++;
      before = image;
    }
    const grid =
      changes >= CLUB_PATH.probeChanges
        ? fineTimes(window_, marks, clipEndMs, slow)
        : sampleTimes(window_, clipEndMs, slow);

    // The marks are sampled too, so each one finds exactly its own frame. The
    // grid still sets the times that speeds are worked out from.
    const markTimes = [marks.takeaway, marks.top, marks.impact];
    const times = [
      ...[...grid, ...after].map((tMs) => ({ tMs, even: true })),
      ...markTimes.map((tMs) => ({ tMs, even: false })),
    ].sort((a, b) => a.tMs - b.tMs);
    const kept: {
      tMs: number;
      fromMs: number;
      even: boolean;
      image: ImageData;
    }[] = [];
    for (const [i, { tMs, even }] of times.entries()) {
      const image = await grab(tMs);
      if (!image) return null;
      const last = kept[kept.length - 1];
      // A clip with fewer frames than samples shows the same one twice.
      if (!last || !sameImage(last.image, image)) {
        kept.push({ tMs, fromMs: tMs, even, image });
      } else if (even && !last.even) {
        last.tMs = tMs;
        last.even = true;
      }
      onProgress((READ_SHARE * (i + 1)) / times.length);
    }
    if (kept.length < 5) throw new Error("too few frames");

    const bodyScale = (torso / region.h) * height;
    const frames: ClubFrame[] = [];
    for (let i = 1; i < kept.length - 1; i++) {
      // Let the page paint and take a Cancel press between frames.
      await new Promise((resolve) => setTimeout(resolve));
      if (signal.aborted) return null;
      const { tMs, fromMs, image } = kept[i]!;
      const found = poseAt(poses, tMs);
      const pose = found ? regionPose(found, region, width, height) : [];
      const pivot = pivotOf(pose);
      frames.push({
        tMs,
        fromMs,
        image,
        pose,
        pivot,
        candidates: offFeet(
          findCandidates(
            kept[i - 1]!.image,
            image,
            kept[i + 1]!.image,
            pivot,
            bodyScale,
          ),
          pose,
          bodyScale,
        ),
      });
      onProgress(READ_SHARE + ((1 - READ_SHARE) * i) / (kept.length - 2));
    }

    const tries: ClubTry[] = [];
    for (const from of clubStarts(frames, marks.takeaway, bodyScale, slow)) {
      await new Promise((resolve) => setTimeout(resolve));
      if (signal.aborted) return null;
      const tried = tryStart(frames, from, marks.impact, bodyScale, slow);
      if (tried) tries.push(tried);
    }
    const best = pickTry(tries, bodyScale);
    const found =
      best && foundTaps(frames, best, marks.takeaway, bodyScale, slow);
    return { width, height, bodyScale, frames, found };
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

/** One capture at a time: with two views, two videos decoding at once is a lot
 * to ask of a phone. */
let queue: Promise<unknown> = Promise.resolve();

/** Starts by itself. `marks` are read then, and again on every `start`. */
export function useClubFrames(
  url: string,
  poses: readonly TimedFrame[],
  aspect: number,
  slow: number,
  marks: ClubMarks,
) {
  const [state, setState] = React.useState<ClubFramesState>({
    status: "capturing",
    progress: 0,
  });
  const run = React.useRef<AbortController | null>(null);

  const begin = () => {
    run.current?.abort();
    const controller = new AbortController();
    run.current = controller;
    const { signal } = controller;
    const capturing = queue.then(() =>
      signal.aborted
        ? null
        : captureSwing(url, marks, poses, aspect, slow, signal, (progress) => {
            if (!signal.aborted) setState({ status: "capturing", progress });
          }),
    );
    queue = capturing.catch(() => null);
    capturing
      .then((capture) => {
        if (capture && !signal.aborted) {
          setState({ status: "ready", capture });
        }
      })
      .catch(() => {
        if (!signal.aborted) setState({ status: "failed" });
      });
  };

  // Leaving, or a different clip, stops the capture.
  const onUrl = React.useEffectEvent(begin);
  React.useEffect(() => {
    onUrl();
    return () => run.current?.abort();
  }, [url]);

  const start = () => {
    setState({ status: "capturing", progress: 0 });
    begin();
  };

  const cancel = () => {
    run.current?.abort();
    setState({ status: "idle" });
  };

  return { state, start, cancel };
}
