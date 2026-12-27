# BikeFit - User Flows

Version 1.1 | 2026-07-04 | Canonical source of truth for flows. Build every branch and every empty/loading/error/offline state shown here. When a flow's behaviour changes, update its diagram in the same PR. A flow that doesn't match the build is a defect.

---

## Flow 0: App map

```mermaid
flowchart TD
    L["/ Landing"] -->|Start your fit| C["/fit Chooser: Quick Fit or Video Fit Analysis"]
    C -->|Quick Fit| W["/fit/new Wizard"]
    C -->|Video Fit Analysis| V["/fit/video Video analysis"]
    L -->|How it works| M["/method Methodology"]
    L -->|Welcome-back card| R["/fit/:id Results"]
    W -->|Calculate| R
    R -->|Save fit| G["/fits Saved fits"]
    R -->|How do I do this?| J["/adjust Adjustment guide"]
    V -->|Recommendation links| J
    G -->|Open| R
    G -->|New fit| C
    L --> S["/settings"]
    S -.->|v1.1| A["Account and sync"]
```

---

## Flow 1: First-time visitor to completed fit (the golden path)

```mermaid
flowchart TD
    A["Visitor lands on /"] --> B{"Saved fits in this browser?"}
    B -->|No| C["Hero: promise + Start your fit CTA"]
    B -->|Yes| D["Welcome back: fit cards + New fit CTA"]
    C --> E["Tap Start your fit"]
    D -->|New fit| E
    E --> F["Wizard opens at step 1: bike type"]
    F --> G["Steps: priority, height, inseam, torso, arm, shoulder, flexibility"]
    G --> H{"Foot length step"}
    H -->|Enter it| I["Review screen"]
    H -->|Skip| I
    I -->|Tap a value| J["Jump back to that step, edit, return to review"]
    J --> I
    I -->|Calculate my fit| K["Staged reveal ~500ms, numbers count up"]
    K --> L["Results: fit cards + sticky action bar"]
    L --> M{"Next action"}
    M -->|Save fit| N["Name dialog, save to IndexedDB"]
    M -->|Print| O["Print stylesheet, browser print dialog"]
    M -->|Start over| P["Confirm discard, back to step 1"]
    N --> Q["Toast: Saved. Link to /fits"]
```

State requirements: wizard draft persists to IndexedDB on every step (refresh-safe); Back never loses data; reveal animation replaced by instant render under `prefers-reduced-motion`.

---

## Flow 2: Measurement step (repeats per measurement)

```mermaid
flowchart TD
    A["Step renders: illustration + how-to + input"] --> B["User enters value"]
    B --> C{"Parseable? Accepts 72.5, 72,5, 28 1/2 in"}
    C -->|No| D["Inline: We couldn't read that. Example shown. Stay on step"]
    D --> B
    C -->|Yes| E{"Within plausible range?"}
    E -->|Yes| F["Store as mm, Continue enabled"]
    E -->|No| G["Amber challenge: That is unusually X. Re-check hint shown"]
    G --> H{"User choice"}
    H -->|Edits value| B
    H -->|Yes, that's right| I["Store as mm + caution flag on this input"]
    F --> J["Continue to next step"]
    I --> J
    J --> K["Draft saved to IndexedDB"]
```

Rules: validate on blur, never on keystroke. Challenge, never hard-block (0 counts and edge values are the user's call). Caution flags carry through to the fit sheet as a CautionBanner.

---

## Flow 3: Results interaction

```mermaid
flowchart TD
    A["Results page for fit"] --> B{"Load source"}
    B -->|Fresh from wizard| C["Staged reveal"]
    B -->|Opened from /fits| D["Instant render, no animation"]
    B -->|Direct URL, id not found| E["Not-found state: This fit isn't on this device. Explain local storage + CTA New fit"]
    C --> F["Fit cards rendered"]
    D --> F
    F --> G{"Per-card actions"}
    G -->|How to apply| H["Collapsible opens: numbered steps"]
    G -->|If it doesn't feel right| I["Troubleshooting collapsible"]
    G -->|Show the method| J["Formula + inputs + modifiers for this card"]
    F --> K{"Sticky bar"}
    K -->|Save fit| L{"Already saved?"}
    L -->|No| M["Name dialog, default name from bike type + date"]
    L -->|Yes| N["Saves changes / rename option"]
    K -->|Print or PDF| O["Print view"]
    K -->|Start over| P["Confirm dialog: discard this unsaved fit?"]
```

---

## Flow 4: Saved fits (garage)

```mermaid
flowchart TD
    A["/fits"] --> B{"Any saved fits?"}
    B -->|No| C["Empty state: illustration + Start your first fit"]
    B -->|Yes| D["Card grid, newest first"]
    D --> E{"Card action"}
    E -->|Open| F["/fit/:id results"]
    E -->|Rename| G["Inline rename, Enter saves, Esc cancels"]
    E -->|Duplicate and edit| H["New draft pre-filled, opens wizard at review step"]
    E -->|Delete| I["Confirm dialog: names the fit, destructive verb button, Cancel focused"]
    I -->|Cancel| D
    I -->|Delete fit| J["Removed + Undo toast ~10s"]
    J -->|Undo| K["Fit fully restored in place"]
    J -->|Timeout| L["Gone from IndexedDB (tombstone if sync enabled)"]
```

Delete rule is universal: every destructive action in the app follows this exact confirm + undo pattern via the one shared `useConfirmDelete` utility.

---

## Flow 5: Units and theme

```mermaid
flowchart TD
    A["User toggles cm/in anywhere"] --> B["Setting persists to IndexedDB + localStorage"]
    B --> C["All displayed values re-render in place, no layout shift"]
    C --> D["Internal storage stays mm always"]
    E["User changes theme in /settings"] --> F["dark / light / system"]
    F --> G["Class applied to html element, persisted, mirrored to cookie for SSR"]
    G --> H["Print output always light regardless of theme"]
```

---

## Flow 6: Export, import, erase (data controls)

```mermaid
flowchart TD
    A["/settings data section"] --> B{"Action"}
    B -->|Export| C["Download bikefit-backup.json: profile + fits + settings + schema version"]
    B -->|Import| D["File picker, validate schema version"]
    D -->|Valid| E{"Existing data present?"}
    E -->|No| F["Import all, success toast with counts"]
    E -->|Yes| G["Choose: merge or replace. Replace requires confirm"]
    D -->|Invalid| H["Error state: what's wrong, nothing changed"]
    B -->|Erase everything| I["Typed confirmation: type erase"]
    I -->|Confirmed| J["Wipe IndexedDB + localStorage, land on fresh /"]
    I -->|Cancelled| A
```

---

## Flow 7: Optional account sync (v1.1)

```mermaid
flowchart TD
    A["/settings account section"] -->|Sign in| B["Magic link email or OAuth via Supabase"]
    B --> C{"Auth success?"}
    C -->|No| D["Error state, local app untouched"]
    C -->|Yes| E{"First sign-in on this device?"}
    E -->|Yes| F["Upload local profile + fits not present remotely"]
    E -->|No| G["Two-way sync"]
    F --> G
    G --> H{"Conflicts? Same record changed both sides"}
    H -->|Yes| I["Last-write-wins by updatedAt, note in sync log"]
    H -->|No| J["Synced. Status chip: Synced just now"]
    I --> J
    K["Sign out"] --> L["Local data stays, copy says so explicitly"]
    M["Offline while signed in"] --> N["Queue changes, chip: Will sync when online"]
    N -->|Back online| G
```

Never blocks: every feature works signed-out. Sync failures degrade to local-only with a status chip, never a modal.

---

## Flow 8: Offline and error handling (cross-cutting)

```mermaid
flowchart TD
    A["App loaded once before"] --> N{"Network answers within 3 s?"}
    N -->|Yes| O["Current version shown, saved copy refreshed"]
    N -->|"No, or offline"| B["Service worker serves the saved shell + assets"]
    B --> C["Wizard, engine, saved fits, settings: all fully functional offline"]
    C --> D["Chip: Offline, everything still works"]
    E["Unexpected render error"] --> F["Route error boundary: friendly message + reload + data is safe reassurance"]
    G["IndexedDB unavailable (private mode edge case)"] --> H["In-memory fallback + banner: results won't persist on this device"]
```

Exception: Video Fit Analysis needs network on its FIRST use per device (the pose model downloads from a public CDN, cached afterward). The rider's video itself never leaves the device. See Flow 9.

---

## Flow 9: Video Fit Analysis (side view, required)

```mermaid
flowchart TD
    A["/fit chooser"] -->|Video Fit Analysis| B["/fit/video intro: side-view upload + recording tips"]
    B -->|Unsupported file type| C["Inline error, nothing changes"]
    C --> B
    B -->|Side video chosen| D["Two-slot layout: side workspace + optional front slot + discomfort question"]
    D --> E{"Pose tracker loads: CDN fetch, first use per device only"}
    E -->|Fails| F["Error note + Try again; playback still works without tracking"]
    F -->|Retry| E
    E -->|Ready| G["Skeleton overlay synced to playback + facing-side vote + live confidence"]
    G -->|Confidence stays low| H["Banner: lighting, side-on camera, fitted clothing"]
    D -->|Play / pause / scrub / 0.25x| G
    D -->|Analyze pedal strokes| I["Plays through once, collecting frames on this device"]
    I -->|Cancel| D
    I -->|Fewer than 2 strokes| J["Failed note: record steady, seated, side-on revolutions"]
    J --> D
    I -->|Done| K["Results section (Flow 11) + timeline ticks with next-BDC / next-3-o'clock jumps"]
    D -->|Choose a different video| B
```

Rules: the video file is NEVER uploaded anywhere (no fetch/XHR of it, no server route). Analysis caps at 60 s / 3600 frames. The wizard-side rules (never hard-block, non-blaming copy) apply throughout.

---

## Flow 10: Front or rear view (optional companion)

```mermaid
flowchart TD
    A["Side workspace on screen"] --> B["Front or rear view slot: guidance + compact dropzone"]
    B -->|Straight-on video chosen| C["Second workspace: overlay + confidence, NO facing-side vote"]
    C -->|Analyze knee tracking| D["Plays through once: knee tracking, symmetry, hip drop"]
    D -->|Fewer than 2 strokes per leg| E["Failed note: both feet in frame, straight-on, steady pedaling"]
    E --> C
    D -->|Done| F["Frontal report joins the results section (Flow 11)"]
    C -->|Remove front video| B
    A --> G["Discomfort question: optional multi-select, None exclusive both ways"]
    G --> H["Kept with the analysis input for future guidance; consumed by nothing yet"]
```

Rules: facing-side detection never runs on a straight-on view (it assumes one side is occluded). Each on-screen video owns its own pose-landmarker instance.

---

## Flow 11: Video results and recommendations

```mermaid
flowchart TD
    A{"Which analyses exist?"} -->|Side only| B["Heading: Fit analysis"]
    A -->|Side + frontal| C["Heading: Complete Fit Analysis"]
    A -->|Frontal only| D["Complete section + prompt to run the side analysis"]
    B --> E["Rules engine over the measurements (lib/fit-rules.ts)"]
    C --> E
    D --> E
    E -->|Nothing triggered| F["All-clear card: everything inside its target range"]
    E -->|Findings| G["ONE primary recommendation, prominent, with confidence chip"]
    G --> H["Secondary findings listed below, one at a time"]
    E --> I["Verdict cards: measured value on target band, in / marginal / out"]
    I --> J["Detail tables: sagittal angles + frontal tracking"]
    G --> K["Retest checklist: one change, settle, re-record same view, compare"]
    J --> L["Disclaimer: guidance, not a professional bike fit; persistent pain means a professional bike fitter or physician"]
    M["New analysis starts or video replaced"] --> N["Stale report cleared; section updates or disappears"]
```

Rules: one change at a time (single primary, rest secondary; deterministic by priority then rule order). Every target range and magnitude in `lib/fit-rules.ts` is a PLACEHOLDER pending owner-confirmed values; no session may tune them silently.

---

## Flow 12: Tip jar (zero pressure)

```mermaid
flowchart TD
    A{"NEXT_PUBLIC_SUPPORT_URL set?"} -->|No| B["Feature fully hidden everywhere"]
    A -->|Yes| C["Permanent quiet homes: Settings section + landing footer link"]
    C --> D["Stripe Payment Link opens in a new tab; payment happens on Stripe's site"]
    A -->|Yes| E{"Gentle note in the garage?"}
    E -->|"No saved fit yet"| F["Never shows before the rider got value"]
    E -->|"Shown within 90 days"| F
    E -->|"Rider said No thanks"| G["Hidden forever"]
    E -->|Otherwise| H["Inline card at the bottom of /fits, never a modal or overlay"]
    H -->|Chip in| D
    H -->|No thanks| G
```

Rules: nothing is ever gated on giving, the copy says so, and nothing about showing, dismissing, or giving is tracked or logged. The softness rules are unit-tested (lib/support.test.ts).

---

## Flow 13: Adjustment guide

```mermaid
flowchart TD
    A["Nav: Adjust"] --> C["/adjust"]
    B["Quick Fit result card: How do I do this?"] --> D["/adjust#section deep link"]
    B2["Video recommendation, primary or secondary"] --> D
    D --> C
    C --> E["Per adjustment: difficulty, time, and tools BEFORE the steps"]
    E --> F["Numbered steps + Pro tips + safety callouts"]
    F --> G{"Bike type (defaults from the latest saved fit)"}
    G -->|Matching or universal| H["Setup variants up front, likely one flagged"]
    G -->|Not matching| I["Behind Show other setups; nothing is unreachable"]
    C --> K["Glossary terms: tap, focus, or hover opens; Escape or outside tap dismisses"]
    C --> L["Print: selector, TOC, and jargon chips hidden; every variant expanded; always light"]
    C --> M["Shop-job boundary list + disclaimer"]
```

Rules: torque discipline is absolute: the app teaches riders to find the printed spec and use a torque wrench, and NEVER states a numeric torque value (enforced by lib/adjustments.test.ts). All definitions come from lib/glossary.ts, single source. Recheck-style video findings (re-record, in-person assessment) carry no wrench link by design.

---

## Flow 14: Golf swing video (GolfFit)

Either camera view works alone; each has its own slot and its own marks. The
golfer says which view a clip is by where they add it. The video never leaves
the device.

```mermaid
flowchart TD
    A[Choose a clip under the view it was filmed from] --> B{Pose tracker loads?}
    B -- No --> B1[Inline error with Try again]
    B1 --> B
    B -- Yes --> B2[Trim to the swing, optional]
    B2 -->|Analyze this swing| C[Analysis runs, Cancel goes back to trim]
    C -->|Cancel| B2
    C --> C1{Longer than 8 s?}
    C1 -- Yes --> C2[Quick pass finds the swing, only that part is read in full]
    C2 -->|Not found, or no swing in it| C3[Read the whole clip]
    C1 -- No --> C3
    C2 --> D
    C3 --> D{Takeaway, top and impact found?}
    D -- No, but a body was read --> E[Say why, offer the mark editor]
    D -- No body read --> E1[Say why, suggest refilming]
    E --> F[Golfer steps through frames and sets all three]
    F --> G{In order?}
    G -- No --> G1[Say which mark to move first, keep the old marks]
    G1 --> F
    G -- Yes --> H[Results above the videos: score, tip, club path, readings]
    D -- Yes --> H1[Page and focus move to the results]
    H1 --> H
    H --> Q{Looks filmed from the other side?}
    Q -- Yes --> Q1[Ask. No tip and nothing saved until answered]
    Q1 -->|Read it as the other view, no second press| C
    Q1 -->|It is this view| H
    H --> I[Second look at the three frames, tip held back]
    I --> J{Second look finishes?}
    J -- No --> J1[Note: single pass only. Tip stays]
    J -- Yes --> K{Clip checks pass?}
    K -- Yes --> L[Tip, its two frames, source, next check]
    K -- One reading affected --> M[Note why. Tips only from the other readings]
    K -- Whole view affected --> N[Note why. No tip from this view]
    H --> O[Golfer moves a mark]
    O --> G
    O --> P[Undo my marks]
    P --> H
```

- On an untrimmed clip, the fastest hand movements are tried in turn until one
  has a whole swing around it. If none does, the message suggests trimming.
- The trim control always sits directly under the video, above the play controls.
  Nothing is read until Analyze is pressed. The view picked first stays on top,
  so its trim control is in sight.
  A failure message goes above the video. Every sport shares this layout.
- Key moment pictures are zoomed to the golfer, with one crop for the whole set.
- Scores always stay visible. A failed check withholds the tip, never the numbers.
- Moving a mark, analyzing the same clip again or adding the other view updates
  that swing's saved result instead of adding another.
- Adding the other view updates the swing already saved. Removing a view, or
  analyzing it again, never takes its numbers out of that saved swing. A
  different clip starts a new one. Nothing is saved while the question about the
  view is open.
- Time at the top, torso tilt, hip shift and hips toward the ball are shown
  without a score.
- A mark set outside the part that was read is refused, with advice to trim.
- The app guesses how much slower than life a clip plays and the golfer can
  change it. Slow motion leaves tempo out of the score and the tips.

### Compare with another swing (optional, one per view)

```mermaid
flowchart TD
    A[Compare with another swing] --> B[Choose a second clip of the same view]
    B --> B1[Trim to the swing, optional]
    B1 -->|Analyze this swing| C[Read the same way, with its own marks]
    C --> D{Swing found?}
    D -- No --> D1[Say why, offer the mark editor or another clip]
    D1 --> C
    D -- Yes --> E[Both side by side, matched at takeaway, top and impact]
    E --> F[One slider, Play, step and jump buttons move both]
    E --> G[Table of both sets of numbers, no verdicts]
    A -->|Close| H[Second clip dropped, nothing saved]
```

### Your swings (/golf/progress)

```mermaid
flowchart TD
    A[Your swings] --> B{Storage opens?}
    B -- No --> B1[Say so, Try again]
    B1 --> B
    B -- Yes --> C{Any saved?}
    C -- No --> C1[Link to the swing video page]
    C -- Yes --> D[Trends per number, then every swing, newest first]
    D -->|Filter by view| D
    D --> E[Edit club, note and launch monitor numbers]
    E --> F{Numbers readable?}
    F -- No --> F1[Say which field, keep the text]
    F1 --> E
    F -- Yes --> D
    D -->|Delete, confirm, Undo| D
```

- Down the line, face on and both together are followed separately.
- A rough read is labelled, and left out of trends and "Since last time".
- Launch monitor numbers are the golfer's own, never measured or scored here.
- Backups carry the history. Restoring one without it keeps what is there.

### Your club's path (runs by itself, one panel per view)

```mermaid
flowchart TD
    A[Results ready] -->|By itself| B[Read the swing frames, progress bar]
    B -->|Cancel| A1[Say it was stopped, Find my club]
    A1 --> B
    B --> C{Frames read?}
    C -- No --> C1[Say so, Try again]
    C1 --> B
    C -- Yes --> S{Club head told apart?}
    S -- Yes --> E
    S -- No --> D[Say so, tap the club head: takeaway, top, impact]
    D -->|Head hidden| D1[Step a frame either way]
    D1 --> D
    D --> E[Path over the frame and as a drawing]
    E --> L{Tapped by hand, and clip goes on past impact?}
    L -- Yes --> L1[Offer the finish frame, optional fourth tap]
    L1 -->|Tapped| L2[Follow-through added]
    L2 --> E
    E -->|Play swing, slow or real speed| M[Line grows behind the club head]
    M -->|End, Pause, or a press on the picture| E
    E --> F{Any guesses?}
    F -- Yes --> F1[Go to the least sure frame]
    F1 --> G
    E --> G[Tap any frame to add or replace a point]
    G --> E
    E -->|Remove this point, confirm, Undo| E
    E -->|Start over, confirm, Undo| D
    E --> K{Mark moved outside the frames read?}
    K -- Yes --> K1[Offer to read the frames again, points cleared]
    K1 --> B
    E --> H{Club head closest to its start at a different time than impact?}
    H -- Yes --> H1[Offer to move the impact mark]
    H1 -->|Golfer presses the button| H2[Mark moves, results recalculate]
    H2 --> E
```

- Tracing is part of the analysis: it starts when the results show, one view at
  a time. Frames stay on the device and are not saved. Removing or changing the
  clip drops them, and so does Analyze again.
- The app looks for something low, a club length from the hands and moving at the
  takeaway, that swings up and comes back to the same spot at impact. It draws the
  path only when one thing fits clearly best, and otherwise asks for taps.
- A found path can be corrected by tapping any frame. Start over switches to taps,
  and Undo brings the found path back.
- The drawing shows the club from the hands to the club head, over a faint body.
- The captured stretch is fixed when tracing starts, so moving a mark keeps the taps.
- Solid line: fairly sure. Dashed: a guess. The downswing is thicker than the
  backswing and a different color, and the follow-through has its own. The path
  runs from the first point to the last, so without a finish point it ends at impact.
- For impact, the app offers the frame where something moves through the first
  tapped spot, since the mark can be a frame or two off.
- Playing shows the frames already read, so nothing is loaded again. A press on
  the picture while it plays stops it and places nothing.
- Touch shows a magnifier above the finger; the point lands on lift, and
  lifting outside the picture places nothing. A keyboard
  moves a crosshair with the arrow keys and places with Enter or Space.
- Down the line, the panel says whether the club came down nearer the ball than
  it went up, from solid points only and with no score. When a guess is in the
  way, it offers to jump to the frame where one more tap would help.
- Slow-motion clips are read at up to 240 real frames a second on the way down.
- No degrees, speed or clubface: one camera cannot measure them, and the panel says so.
- The impact mark never moves by itself.
