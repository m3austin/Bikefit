# GolfFit: trust, speed, history, comparison and new readings

Follows the club path design of 2026-12-25. Everything stays on the device, and
no new number gets a score or a tip until it has a sourced range.

## Problems found in testing

1. The first screen accepts only a down-the-line clip. A face-on clip put there
   was scored 9.5 with no warning.
2. After an analysis the page stays where it was, with the score about three
   phone screens down, the tip five and the club path seven.
3. A 20 second clip is read 60 times a second from end to end for a swing that
   lasts about a second.
4. Every result is saved but only the last one is ever shown, and a one-view
   score can be compared with a two-view score.

## 1. Camera view

- The first screen shows one card per view: diagram, caption, choose button.
  Picking a file picks the view.
- Golf analyses start by themselves once the clip has loaded.
- `viewMismatch(frames, marks, aspect, view)` compares shoulder width with torso
  length around takeaway. From behind, the shoulders line up; from the front
  they are wide. A clear mismatch raises an "other-view" issue, which withholds
  tips and offers "Use as face on" (or "down the line") and "It is right".
  It only warns; it never moves a clip by itself.

## 2. Results first

- Results render above the videos. When a result first appears, focus and the
  page move to its heading.
- Order for golf: score, change since last time, the tip and its frames, club
  path, readings, comparison, category scores, key moments. A row of links under
  the heading jumps to each part. Other sports keep their order.

## 3. Faster analysis and slow motion

- Clips over 8 seconds get a quick first pass every 150 ms. `locateSwing` finds
  the swing in it, and only that stretch is read in full. If the quick pass is
  unsure, or the full read finds no swing in the stretch, the whole clip is read
  as before.
- `slow` is how many times slower than life the clip plays: 1, 2, 4 or 8. It is
  the smallest factor at which a swing has a plausible downswing, and the golfer
  can change it. Swing detection works in real time (video time divided by
  `slow`); marks and seeking stay in video time. Durations shown are real.
- Tempo tips stay withheld in slow motion, because phones often change speed
  partway through a clip.
- The club trace reads the way down at up to 240 real frames a second when the
  clip has them, within the same memory limit.

## 4. Swing history: /golf/progress

- Lists saved swings, newest first, with date, view, score and numbers, plus a
  small trend per number. Delete follows the universal delete rule.
- Each swing can carry a club, a note and launch monitor numbers typed in by the
  golfer: club speed, ball speed, carry, spin, club path, face angle and attack
  angle. They are stored as typed, are never scored, and never leave the device.
- `variant` becomes `swing-dtl`, `swing-face` or `swing-both`, so only like is
  compared with like. Old `swing` rows are upgraded from the numbers they hold.
- A clip that failed the checks is saved with `rough: true` and labelled.
- Backups include the history.

## 5. Compare two swings

- A section in the results: pick a second clip of the same view. It is analyzed
  the same way, then both play side by side on one control, matched at
  takeaway, top and impact, with a table of both sets of numbers.
- `swingTime` maps a shared phase to video time: 0 takeaway, 1 top, 2 impact,
  straight lines between. Before 0 and after 2 it counts real seconds.
- Videos are not stored, so both clips are chosen each time.

## 6. New readings, none scored

- **Way down against way up** (down the line, from the club path). The sideways
  gap between the way down and the way up at 25, 40 and 55 percent of the
  height, in torso lengths, positive toward the ball. Shown only from solid
  points, and only when at least two heights are readable. In testing on solid
  points the largest error was 0.07 torso lengths on the real clip and 0.19 on
  drawn ones, and the reading never named the opposite side.
- **Hips toward the ball** (down the line, from the re-checked frames). Hip
  movement over the ankles from takeaway to impact, as a percent of body height.
- **Low point: built, tested and dropped.** At 240 frames a second a full swing
  still moves the club head 0.3 to 0.5 torso lengths between frames. Where a
  curve could be fitted, 22 of 23 drawn clips gave the wrong answer.
- Source for both: Martin, Clark and Keshtmand, 2026
  (arXiv 2611.11515), a preprint whose labels no coach checked.

## Shared contracts

- `SwingViewResult.slow: number` (1 = normal speed).
- `ScoreDashboard` props: `tipFirst?: boolean`, `afterTip?: ReactNode`,
  `historyRough?: boolean`.
- All thresholds are `PLACEHOLDER`.
