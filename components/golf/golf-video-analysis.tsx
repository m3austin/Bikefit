"use client";

import * as React from "react";

import { VideoDropzone } from "@/components/fit/video-dropzone";
import { GolfResultsSection } from "@/components/golf/golf-results";
import { useSwingView } from "@/components/golf/use-swing-view";
import { CameraSetupDiagram } from "@/components/kernel/camera-setup";
import { usePrefersReducedMotion } from "@/components/kernel/use-reduced-motion";
import { VideoWorkspace } from "@/components/kernel/video-workspace";

/*
 * GolfFit swing video analysis: a down-the-line view and a face-on view,
 * either or both, composed on the kernel video workspace. The two views
 * have their own labeled slots, and the golfer picks: the app only asks when a
 * clip looks like the other one. Results come first, above the videos.
 * Videos never leave the device (kernel rule); object URLs are created and
 * revoked in event handlers only (StrictMode-safe, same as cycling).
 */

const CAPTURE_HINT =
  "Normal speed gives you a tempo reading. Slow motion leaves tempo out, but shows the club far better.";

const TIPS = [
  "One full swing per clip, with a second of stillness at address before you start. The stillness is how the analysis finds your setup.",
  "Tripod or a propped phone at about hand height; whole body and club in frame through the finish.",
  "60 frames a second if your phone offers it, and nobody else near you in the picture.",
  "Good, even light. Golf happens outside, which helps.",
];

const VIEWS = [
  {
    id: "dtl",
    name: "Down the line",
    diagram: "golf-dtl",
    best: "Camera behind you, looking along the target line. Best view for posture and the club's path.",
    helper: "Reads your tempo, posture, and head movement, on this device.",
    choose: "Choose down-the-line video",
    prompt: "Drag a down-the-line video here, or choose a file",
  },
  {
    id: "face",
    name: "Face on",
    diagram: "golf-face",
    best: "Camera directly in front of you, square to the target line. Best view for turn, sway, and head movement.",
    helper: "Reads your turn, slide, and lead arm, on this device.",
    choose: "Choose face-on video",
    prompt: "Drag a face-on video here, or choose a file",
  },
] as const;

export function GolfVideoAnalysis() {
  const dtl = useSwingView("dtl");
  const face = useSwingView("face", "marks-face");
  const views = { dtl, face };
  const reducedMotion = usePrefersReducedMotion();
  // The view picked first stays on top, so its trim control is in sight.
  const [first, setFirst] = React.useState<"dtl" | "face">("dtl");

  // A finished pass takes the golfer to the numbers. Moving a mark later does
  // not: the capture stays the same, so the page stays where it is.
  const ready = (v: typeof dtl) => (v.result ? v.cap : null);
  const dtlReady = ready(dtl);
  const faceReady = ready(face);
  const shownRef = React.useRef<{ dtl: unknown; face: unknown }>({
    dtl: null,
    face: null,
  });
  const jump = React.useEffectEvent(() => {
    const heading = document.getElementById("results");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  });
  React.useEffect(() => {
    const before = shownRef.current;
    shownRef.current = { dtl: dtlReady, face: faceReady };
    if (
      (dtlReady && dtlReady !== before.dtl) ||
      (faceReady && faceReady !== before.face)
    ) {
      jump();
    }
  }, [dtlReady, faceReady]);

  /** The clip was filmed from the other side: move it, or trade places. */
  const moveToOther = (from: "dtl" | "face") => {
    const here = views[from];
    const to = from === "dtl" ? "face" : "dtl";
    const there = views[to];
    const file = here.slot?.file;
    const other = there.slot?.file;
    if (!file) return;
    if (other) here.select(other, true);
    else {
      here.clear();
      setFirst(to);
    }
    there.select(file, true);
  };

  if (!dtl.slot && !face.slot) {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <p className="measurement text-sm font-medium uppercase tracking-wide text-accent">
            GolfFit
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Film one swing, from behind or face on
          </h1>
          <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
            Set your phone down, hit one shot, then pick the video under the
            view you filmed. Trim it to the swing if you like, then press
            Analyze. It all happens on this device, and the video is never
            uploaded anywhere. Either view works; both together see the most.
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-ink">
            Where was the camera?
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:gap-6">
            {VIEWS.map((v) => (
              <section
                key={v.id}
                aria-label={v.name}
                className="flex flex-col gap-3"
              >
                <CameraSetupDiagram view={v.diagram} className="flex-1 p-3" />
                <VideoDropzone
                  minimal
                  onSelect={(file) => {
                    setFirst(v.id);
                    views[v.id].select(file);
                  }}
                  chooseLabel="Choose video"
                />
              </section>
            ))}
          </div>
          <p className="max-w-prose text-sm text-ink-muted">
            An mp4, mov, or webm file. {CAPTURE_HINT}
          </p>
          <p className="hidden max-w-prose text-sm text-ink-muted pointer-fine:block">
            Clip in Google Photos or iCloud? Download it to this computer first,
            or open this page on your phone.
          </p>
        </div>

        <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-5">
          <h2 className="text-sm font-medium text-ink">
            For a reading the app can trust
          </h2>
          <ul className="flex flex-col gap-2 text-sm leading-relaxed text-ink-muted">
            {TIPS.map((tip) => (
              <li key={tip} className="flex gap-2">
                <span className="text-accent" aria-hidden="true">
                  •
                </span>
                {tip}
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      <h1 className="sr-only">Swing video analysis</h1>

      <GolfResultsSection
        dtl={dtl.result}
        face={face.result}
        clips={{ dtl: dtl.slot?.id, face: face.slot?.id }}
        onOtherView={moveToOther}
      />

      {(first === "dtl" ? VIEWS : [...VIEWS].reverse()).map((v) => {
        const { slot, clear, select, workspace } = views[v.id];
        return (
          <section
            key={v.id}
            aria-label={`${v.name} video`}
            className="flex flex-col gap-3 border-t border-line pt-8 first-of-type:border-t-0 first-of-type:pt-0"
          >
            {slot ? (
              <VideoWorkspace
                key={slot.url}
                videoUrl={slot.url}
                fileName={slot.file.name}
                label={v.name}
                analyzeLabel="Analyze this swing"
                analyzeHelper={v.helper}
                runningNoun="your swing"
                {...workspace}
                onChooseDifferent={clear}
              />
            ) : (
              <>
                <div className="flex flex-col gap-1">
                  <h2 className="text-lg font-semibold text-ink">
                    {v.name}{" "}
                    <span className="font-normal text-ink-muted">
                      (optional)
                    </span>
                  </h2>
                  <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
                    {v.best} Film the same kind of swing as the other view.
                  </p>
                </div>
                <VideoDropzone
                  captureHint={CAPTURE_HINT}
                  compact
                  onSelect={select}
                  prompt={v.prompt}
                  chooseLabel={v.choose}
                />
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
