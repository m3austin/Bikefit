# GolfFit club path panel: design

The golfer taps the club head in three frames and the app draws where it went:
over the video, and beside it as a plain reconstruction. Follows
2026-12-25-golf-swing-checks-design.md, which reserved this step.

The owner asked for this to be built without further questions, so the choices
below were made for them and are open to change.

## What the golfer does

1. After an analysis, presses **Trace my club** on a view.
2. The app captures the frames of the swing, on the device.
3. It shows the takeaway, top and impact frames in turn: tap the club head in
   each.
4. The path appears. Solid where the app is fairly sure, dashed where it is
   guessing. A slider steps through the frames.
5. If any of it is unsure, one button jumps to the least sure frame. Tapping
   there redraws everything. Optional, and can be repeated.
6. If the club head came back to its starting spot at a different time than the
   impact mark, the app says so and offers to move the mark. It never moves it
   by itself.

## Why taps, and not fully automatic

Without taps the search locks on to shoes, sleeves and shadows. With three taps,
counting only what the panel draws (between the first and last tap), five
trials per clip with the taps and marks nudged each time:

| Clip | Solid | Points in the right place | Wrong solid points, worst trial |
|---|---|---|---|
| Real, 30 fps, down the line | 75% | 98% | 0 |
| Drawn, 60 fps, down the line | 75% | 100% | 0 |
| Drawn, 60 fps, face on | 86% | 100% | 0 |
| Drawn, 30 fps, handheld | 81% | 98% | 0 |
| Drawn, 30 fps, heavy blur | 49% | 88% | 1 |
| Drawn, 30 fps, dim and noisy | 50% | 83% | 0 |
| Drawn, silver iron on a pale background | 75% | 92% | 1 |

"Right place" is within 0.2 torso lengths of the true position. Tapping the
least sure frame three more times took the real clip to 99% solid, none wrong.

One real clip is thin evidence, so every constant is a PLACEHOLDER. A wrong
solid point is possible, which is why the path is always drawn over the real
frame and any point can be replaced by tapping.

## How it works

Kernel, `lib/kernel/object-path.ts`, sport-agnostic, pure:

- **Candidates.** For each frame, the smaller of the differences to the frame
  before and after leaves only what is moving now. The strongest blobs become
  candidates, each with its motion, its average color, and whether movement
  carries on past it, seen from the hands (a sleeve does, a club head does not).
- **Path.** The cheapest path through one candidate per frame, by motion, match
  to the tapped color, reach from the hands, and smoothness. Tapped frames are
  fixed.
- **Margin.** How much worse the best path would get if this frame's point were
  somewhere else. At or above 1.5 the point is `sure`; below, or with nothing to
  compare against, `estimate`.

Interface (fixed, both sides build to it):

```ts
export type RgbaImage = { width: number; height: number; data: Uint8ClampedArray };
export type Rgb = readonly [number, number, number];
export type PathCandidate = { x: number; y: number; motion: number; color: Rgb; beyond: number };
export type PathFrame = { tMs: number; pivot: Point2 | null; candidates: readonly PathCandidate[] };
export type PathTap = { index: number; x: number; y: number; color: Rgb };
export type PathPoint = { index: number; tMs: number; x: number; y: number; kind: "tapped" | "sure" | "estimate"; margin: number };
export function averageColorAt(image: RgbaImage, at: Point2, bodyScale: number): Rgb;
export function findCandidates(prev: RgbaImage, current: RgbaImage, next: RgbaImage, pivot: Point2 | null, bodyScale: number): PathCandidate[];
export function tracePath(frames: readonly PathFrame[], taps: readonly PathTap[], bodyScale: number): PathPoint[];
export function sameImage(a: RgbaImage, b: RgbaImage): boolean;
```

All coordinates are pixels of the captured image. `bodyScale` is torso length in
those pixels.

Golf, `lib/sports/golf/club-path.ts`, pure: the time window (100 ms before
takeaway to 100 ms after impact), the part of the picture to capture (the body
plus the club's reach), backswing and downswing split at the top, the trim to
the first and last tap (outside them the club is often still or gone, and the
trace drifts onto something else), the least sure frame, and `closestReturn`
for the impact suggestion.

Components: `components/golf/use-club-frames.ts` (capture) and
`components/golf/club-path-panel.tsx` (interface). Frames are captured from a
private hidden video, cropped, at most 640 px on the long side and 90 frames,
duplicates dropped, and released on unmount.

## Decisions

- No numbers. One camera cannot give club path in degrees, speed, clubface or
  ball flight, and the panel says so in one line.
- The trace is not saved with the result. It lives while the clip is open.
- The window is fixed when tracing starts, so moving a mark never loses taps. If
  a mark leaves the window, the panel offers to read the frames again.
- Both views get a panel. Each is independent.
- Keyboard: arrow keys move a crosshair, Enter places the point.
- Color is never the only signal: line style separates sure from estimated,
  the downswing is thicker than the backswing, and start, top and impact are
  labelled.
- Removing a point and starting over ask first and can be undone. A point placed
  after the first three can be undone too, since a stray touch is easy.

## Out of scope

Speed, degrees, clubface, swing plane lines, comparing two traces, saving or
sharing the picture.

## Added 2026-12-26: follow-through and playback

- Frames are kept for 700 ms after impact, every 33 ms once past the strike, so
  at most 18 more pictures are held. A fourth, optional tap at the finish says
  where the swing ends; without it the path stops at impact as before.
- After the second tap, the app offers the frame where the fastest movement
  passes through the first tapped spot. On the real clip the impact mark was two
  frames early, and a tap there sent the line to the golfer's feet.
- **Play swing** steps through the frames already read, at a quarter of real
  speed or at real speed, and draws the line up to the frame on screen.
- Checked on one real 30 fps clip against positions read by eye: with four taps,
  19 of the 20 visible frames in the 0.7 s after impact, one of them the tap
  itself, were within 0.2 torso lengths. The miss is where the club passes behind the body, and it
  is drawn as a guess.
