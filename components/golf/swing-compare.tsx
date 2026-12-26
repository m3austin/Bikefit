"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";

import { VideoDropzone } from "@/components/fit/video-dropzone";
import type { SwingViewResult } from "@/components/golf/golf-results";
import { useSwingView } from "@/components/golf/use-swing-view";
import { VideoWorkspace } from "@/components/kernel/video-workspace";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import type { SwingMarks, SwingView } from "@/lib/sports/golf/biomechanics";
import {
  COMPARE,
  compareRows,
  phaseAt,
  swingTime,
  timeline,
} from "@/lib/sports/golf/compare";

/*
 * A second clip of the same view beside the first one. The second clip lives
 * only while this is open and is never written to history.
 */

const marksOf = ({ report }: SwingViewResult): SwingMarks => ({
  takeaway: report.phases.takeawayTMs,
  top: report.phases.topTMs,
  impact: report.phases.impactTMs,
});

/** Both clips on one control. Neither ever plays by itself: each is seeked to
 * the shared moment, so they cannot drift apart. */
function Players({
  first,
  second,
}: {
  first: SwingViewResult;
  second: SwingViewResult;
}) {
  // The second clip was just read, further down: come up to the two together.
  const top = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView?.({ block: "start" });
  }, []);
  const videos = React.useRef<(HTMLVideoElement | null)[]>([null, null]);
  const targets = React.useRef([0, 0]);
  const sent = React.useRef<(number | null)[]>([null, null]);
  const posRef = React.useRef(0);
  const [ends, setEnds] = React.useState([Infinity, Infinity]);
  const [chosen, setChosen] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [status, setStatus] = React.useState("");

  const marks = marksOf(first);
  const line = timeline(marks, first.slow, ends[0]!);
  const pos = Math.min(Math.max(chosen, line.start), line.end);
  const phase = phaseAt(line, pos);
  const firstS = swingTime(marks, phase, first.slow, ends[0]!) / 1000;
  const secondS =
    swingTime(marksOf(second), phase, second.slow, ends[1]!) / 1000;

  // A video still seeking is left alone; its "seeked" brings it up to date.
  const apply = React.useCallback((i: number) => {
    const video = videos.current[i];
    const target = targets.current[i]!;
    if (!video || video.seeking || sent.current[i] === target) return;
    sent.current[i] = target;
    video.currentTime = target;
  }, []);

  React.useEffect(() => {
    posRef.current = pos;
    targets.current = [firstS, secondS];
    apply(0);
    apply(1);
  }, [apply, pos, firstS, secondS]);

  React.useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      if (!videos.current.some((v) => v?.seeking)) {
        const next = posRef.current + ((now - last) / 1000) * COMPARE.rate;
        last = now;
        posRef.current = Math.min(next, line.end);
        setChosen(posRef.current);
        if (next >= line.end) {
          setPlaying(false);
          setStatus("Both videos reached the end.");
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    });
    const onHide = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [playing, line.end]);

  const go = (to: number, say = "") => {
    setPlaying(false);
    setChosen(Math.min(Math.max(to, line.start), line.end));
    setStatus(say);
  };

  const playPause = () => {
    if (playing) return go(pos, "Paused.");
    if (pos >= line.end) {
      posRef.current = line.start;
      setChosen(line.start);
    }
    setPlaying(true);
    setStatus("Playing both at a quarter of real speed.");
  };

  const jumps = [
    { label: "Takeaway", to: 0 },
    { label: "Top", to: line.top },
    { label: "Impact", to: line.impact },
  ];

  return (
    <div
      ref={top}
      tabIndex={-1}
      role="group"
      aria-label="Both swings side by side"
      className="flex scroll-mt-32 flex-col gap-3 outline-none"
    >
      <div className="grid grid-cols-2 gap-2">
        {[
          { label: "This swing", url: first.url },
          { label: "Other swing", url: second.url },
        ].map(({ label, url }, i) => (
          <figure key={label} className="flex min-w-0 flex-col gap-1">
            <figcaption className="text-sm font-medium text-ink">
              {label}
            </figcaption>
            <video
              key={url}
              ref={(el) => {
                videos.current[i] = el;
              }}
              src={url}
              muted
              playsInline
              preload="auto"
              aria-label={label}
              className="max-h-[60dvh] w-full rounded-md bg-surface-2 object-contain"
              onLoadedMetadata={(e) => {
                const ms = e.currentTarget.duration * 1000;
                if (ms > 0) {
                  setEnds((all) => all.map((v, n) => (n === i ? ms : v)));
                }
                sent.current[i] = null;
                apply(i);
              }}
              onSeeked={() => apply(i)}
            />
          </figure>
        ))}
      </div>

      <div role="group" aria-label="Both videos" className="flex flex-col gap-2">
        <Slider
          aria-label="Moment in both swings"
          aria-valuetext={`${pos.toFixed(2)} s from takeaway`}
          className="min-h-11"
          min={line.start}
          max={line.end}
          step={0.01}
          value={[pos]}
          onValueChange={([v]) => go(v ?? 0)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={playPause}>
            {playing ? <Pause /> : <Play />}
            {playing ? "Pause" : "Play"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Step both back"
            onClick={() => go(pos - COMPARE.stepS)}
          >
            <ChevronLeft />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Step both forward"
            onClick={() => go(pos + COMPARE.stepS)}
          >
            <ChevronRight />
          </Button>
          {jumps.map((j) => (
            <Button
              key={j.label}
              type="button"
              variant="outline"
              onClick={() => go(j.to, `Showing ${j.label.toLowerCase()}.`)}
            >
              {j.label}
            </Button>
          ))}
        </div>
        <p role="status" className="sr-only">
          {status}
        </p>
      </div>
    </div>
  );
}

function Numbers({
  view,
  first,
  second,
}: {
  view: SwingView;
  first: SwingViewResult;
  second: SwingViewResult;
}) {
  const head = "py-2 pr-2 text-left align-bottom font-medium";
  const cell = "measurement py-2 pr-2 text-ink";
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Both swings in numbers</caption>
          <thead className="text-ink-muted">
            <tr>
              {["Number", "This swing", "Other swing", "Difference"].map((h) => (
                <th key={h} scope="col" className={head}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {compareRows(view, first, second).map((r) => (
              <tr key={r.label} className="border-t border-line">
                <th scope="row" className={`${head} text-ink`}>
                  {r.label}
                </th>
                <td className={cell}>{r.first}</td>
                <td className={cell}>{r.second}</td>
                <td className={cell}>{r.difference}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {first.slow > 1 || second.slow > 1 ? (
        <p className="max-w-prose text-sm text-ink-muted">
          Tempo is left out because a clip plays in slow motion, and phones can
          change speed partway through.
        </p>
      ) : null}
      <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
        Difference is this swing minus the other. Some of it comes from where
        the camera stood, so film both from the same spot.
      </p>
    </div>
  );
}

function OtherClip({
  view,
  name,
  first,
}: {
  view: SwingView;
  name: string;
  first: SwingViewResult;
}) {
  const { slot, select, clear, result, workspace } = useSwingView(
    view,
    `compare-marks-${view}`,
  );
  // Leaving drops the clip and frees its object URL.
  React.useEffect(() => clear, [clear]);

  const issues = [
    { who: "This swing", list: first.check?.issues ?? [] },
    { who: "Other swing", list: result?.check?.issues ?? [] },
  ].flatMap(({ who, list }) => list.map((i) => `${who}: ${i.message}`));

  if (!slot) {
    return (
      <VideoDropzone
        compact
        captureHint="Pick a second swing filmed from the same spot."
        onSelect={select}
        prompt={`Drag another ${name.toLowerCase()} video here, or choose a file`}
        chooseLabel="Choose second video"
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {result?.otherView ? (
        <div
          role="group"
          aria-label="Check the other camera view"
          className="flex flex-col items-start gap-2 rounded-md border border-warn/50 bg-warn/10 p-4"
        >
          <p className="max-w-prose text-sm text-ink">
            The other swing looks filmed from the other side, so the comparison
            may mean little.
          </p>
          <Button type="button" variant="outline" onClick={result.confirmView}>
            It is {name.toLowerCase()}
          </Button>
        </div>
      ) : null}
      {issues.length > 0 ? (
        <ul
          aria-label="Clip checks for the comparison"
          className="flex flex-col gap-1 rounded-md border border-warn/50 bg-warn/10 p-4 text-sm text-ink-muted"
        >
          {issues.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      ) : null}
      {result ? (
        <>
          <Players key={result.url} first={first} second={result} />
          <Numbers view={view} first={first} second={result} />
        </>
      ) : null}
      <VideoWorkspace
        key={slot.url}
        videoUrl={slot.url}
        fileName={slot.file.name}
        label="Other swing"
        analyzeLabel="Analyze this swing"
        analyzeHelper="Reads the second swing the same way, on this device."
        runningNoun="the other swing"
        {...workspace}
        onChooseDifferent={clear}
      />
    </div>
  );
}

export function SwingCompare({
  view,
  name,
  first,
}: {
  view: SwingView;
  name: string;
  first: SwingViewResult;
}) {
  const [open, setOpen] = React.useState(false);
  const titleId = React.useId();
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-lg font-semibold text-ink">
          Compare with another swing
          <span className="sr-only">, {name.toLowerCase()}</span>
        </h3>
        <p className="max-w-prose text-sm leading-relaxed text-ink-muted">
          Play this swing beside another one filmed from the same spot, matched
          at takeaway, top, and impact.
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        aria-expanded={open}
        aria-describedby={titleId}
        onClick={() => setOpen(!open)}
      >
        {open ? "Close comparison" : "Compare with another swing"}
      </Button>
      {open ? <OtherClip view={view} name={name} first={first} /> : null}
    </section>
  );
}
