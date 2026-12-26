# GolfFit swing checks: design

Source: the "Swing Lab" prompt kit (GolfClubHeadSwingTrack/PROMPT.md), folded
into the existing GolfFit module instead of built as a separate app.

## In scope

1. **Correctable marks.** Takeaway, top and impact can be moved to any frame.
   Each mark says whether the app or the golfer set it. Marks can also be
   placed by hand when automatic detection fails.
2. **Frame re-check.** Each mark, plus frames 33 ms either side, is decoded
   again and read by a separate IMAGE-mode landmarker that looks for up to two
   people.
3. **Clip checks.** Second person, small subject, hidden joints, hands that do
   not rise and return, slow motion, and posture readings that disagree.
4. **Posture card (down the line).** Torso tilt at takeaway, near impact, and
   the signed change, each the median of the re-checked frames.
5. **Hip shift card (face on).** Hip midpoint movement from takeaway to the
   top as a percent of stance width, with screen direction. Direction relative
   to the target only after the golfer says which way the target is. Unscored.
6. **Evidence for the tip.** Two frames, a source where a real one exists, and
   what to check on the next swing.

7. **Jump buttons and time at the top.** One tap to setup, takeaway, top,
   pre-impact, impact and finish, the torso angle at setup, top, pre-impact and
   impact, and how long the hands stay near their top position. Pre-impact is
   the hands three quarters of the way down, not a body height.

Also fixed: every analysis now starts with a new pose tracker. A reused one
carried its last motion into the next pass, so one clip gave different numbers
each time. This is in the shared player, so it applies to every sport.

Also fixed: the key-frame strip printed "held" at the top whatever was
measured, and labelled the largest change in the swing as the change at impact.

## Decisions

- Failed checks never block. The numbers stay visible and the affected **tip**
  is withheld, with the reason and how to refilm.
- Each issue names what it affects: everything from that view, posture only,
  or tempo only. An untrusted view never silences the other one.
- Every threshold is a `PLACEHOLDER`. `GOLF_TARGETS` is unchanged.
- Correcting a mark replaces that clip's saved result, so progress compares
  swings, not edits to the same swing.
- Model loading stays on the CDN, as documented in lib/pose-landmarker.ts.

## Out of scope

Club head tracing with a side panel of the path (next, reusing the marks and
frame stepping; tracked points solid, estimates dashed), clubface, speed, ball flight, and detecting which view was filmed.
