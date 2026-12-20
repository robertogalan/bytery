# Design audit: apps/web

Impeccable `critique` and `audit` of the web app, run against the real server on the fake runner and against the demo build, in both themes at 1440x900 and 390x844. Mode: Operate (existing code, `PRODUCT.md` present, no `DESIGN.md`).

The "before" scores are judgments made from the findings below as they stood at commit `041c1d2`. The "after" column is the same judgment once the fixes were in and re-measured.

## Audit health score

| # | Dimension | Before | After | Key finding |
|---|-----------|--------|-------|-------------|
| 1 | Accessibility | 2 | 3 | Text under 4.5:1 in both themes, no keyboard way to move a card, focus lost when overlays closed |
| 2 | Performance | 2 | 3 | One server message repainted every screen; 2,000 feed rows scrolled at 45 fps |
| 3 | Theming | 3 | 4 | Tokens everywhere, but five of them failed contrast on some surfaces |
| 4 | Responsive | 2 | 3 | Seven-column board scrolled sideways at 1440; steering row overflowed on a phone |
| 5 | Anti-patterns | 3 | 4 | `impeccable detect` reports nothing; disabled controls were shown where hiding was right |
| | **Total** | **12/20** | **17/20** | |

## Design health score (Nielsen)

| # | Heuristic | Before | After | Key issue |
|---|-----------|--------|-------|-----------|
| 1 | Visibility of system status | 3 | 4 | No spoken run status; toasts were not a live region |
| 2 | Match with the real world | 2 | 3 | "1 turns", "Pull request: Not opened yet" on a local repository, snooze shown as free text |
| 3 | User control and freedom | 2 | 3 | Steering buttons disabled on a finished task; no action offered for Planned or Blocked |
| 4 | Consistency and standards | 2 | 3 | Deploy field names differed from the server; segmented controls used `aria-pressed` |
| 5 | Error prevention | 3 | 3 | Board let you try a move the server refuses (to Running) |
| 6 | Recognition over recall | 3 | 3 | Support agents' lines appeared under an unrelated stage |
| 7 | Flexibility and efficiency | 2 | 3 | Mouse-only board; verbosity control shown where it did nothing |
| 8 | Aesthetic and minimalist | 3 | 3 | Five empty columns took most of the board |
| 9 | Help users recover from errors | 3 | 3 | Blocked task did not say why or link to its question |
| 10 | Help and documentation | 2 | 2 | Not addressed in this pass |
| | **Total** | **25/40** | **30/40** | |

## Findings

| # | Sev | Element | Why it fails | Change | Status |
|---|-----|---------|--------------|--------|--------|
| 1 | P2 | Counts ("1 turns") | Wrong plural | `count(n, one, many)` in `lib.ts`, used for turns, lines, tasks, questions, findings | FIXED |
| 2 | P1 | Run screen steering row | Disabled buttons on a task that cannot be steered | Steering shows only while the task is live. Review: Approve and ship + Send feedback. Blocked: the reason and "Answer in the Inbox". Done: Send feedback. Planned, Queued, Inbox: Queue it / Remove | FIXED |
| 3 | P2 | Task facts, pull request | "Not opened yet" is wrong for a local repository | "None (local repository)" when the project repo is a local path | FIXED |
| 4 | P1 | Inspector | Support agents' events listed under whichever stage was selected | Support pills are buttons; selecting one shows that agent's events for the task (filtered by `who`) | FIXED |
| 5 | P3 | Top-bar level control | Shown on screens where it does nothing | Only on Run and Activity | FIXED |
| 6 | P1 | Deploy forms | Hardcoded, with field names the server does not use | Picker and forms rendered from `GET /api/providers`; planned providers disabled with a tag, untested ones carry a note; the demo recording carries the same list | FIXED |
| 7 | P2 | Snooze | Sent free text | Sends an ISO timestamp for tomorrow 09:00 local, shown as "until tomorrow 09:00". Autopilot switches kept | FIXED |
| 8 | P1 | Text colours | Under 4.5:1, see the contrast table | Tokens lifted; a separate `--accent-text` in dark | FIXED |
| 9 | P1 | Board, overlays | No keyboard move, focus dropped after close, no live regions | `[` and `]` move the focused card, a "Move to" menu on each card, `useReturnFocus`, focus trap in palette and chat, `role="status"` toasts (`alert` for errors), spoken run status, `radiogroup`/`tab`/`switch` roles | FIXED |
| 10 | P2 | Empty, loading, error states | Blank or abrupt | First-run panel, `Empty` and `Skeleton` on each screen, "Task not found" and "Not found" screens | FIXED (the provider-list error state was not exercised) |
| 11 | P1 | Board at 1440 | Scrolled sideways | `--col-min: 132px`, `--col-max: 320px`; an empty column folds to a 38px rail with name and count, and opens on click or drop | FIXED |
| 12 | P2 | Run head | Layout shift of 0.054 when a run started or ended (steering row appeared above the graph) | Steering moved into the rounds row, which is always present; the status line always renders. Now 0.0013 | FIXED |
| 13 | P2 | Activity, long list | 45 fps while scrolling 2,000 rows | Entrance animations fill `backwards` only, and a page loaded by "Show older" does not animate. Now 60 fps | FIXED |
| 14 | P2 | Rapid navigation | A skipped view transition logged an unhandled rejection | `ready` rejection handled | FIXED |
| 15 | P2 | Two quick card moves | The server's answer to the first move briefly put the card back | Pending local changes stay on top until their request settles | FIXED |
| 16 | P3 | Disabled buttons | 2.3 to 3.7:1 at 45% opacity | Left. WCAG exempts inactive controls, and the dimming is what says "disabled" | LEFT |
| 17 | P3 | Inspector, Full level | A raw fenced JSON reply wraps as prose | Left. Needs a decision on how Full should render raw output | LEFT |
| 18 | P3 | Help | No in-app help for keyboard shortcuts | Left. Out of scope for this pass | LEFT |

## Contrast

Measured in the browser for every visible text node against its effective background, 8,016 text nodes over 33 routes in both themes. After the fixes the only results under 4.5:1 are disabled buttons (finding 16) and the hidden save bar at opacity 0.

| Before | Where | Fix |
|--------|-------|-----|
| 1.97 light, 2.24 dark | Graph support label at opacity .42 | Dimming no longer applied through opacity on text |
| 2.43 light, 3.45 dark | Graph node name at opacity .42 | Same |
| 2.54 light, 2.87 dark | Label and "Waiting" chip at opacity .55 | Same |
| 4.35 dark | `--faint` on `--raised` | `#8a8b84` to `#96978f` (5.07 on raised, 4.67 on hover) |
| 4.24 dark | `--accent` as text on `--raised` | New `--accent-text: #ff7aa6` (5.06 on raised) |
| 4.32 dark (computed from the tokens, not seen on a screen) | `--bad` on `--hover` | `#ff7a70` to `#ff8379` (4.54) |
| 4.47 light | `--accent` on its soft tint | `#c81d62` to `#b31656` (4.69 to 5.6) |
| Under 4.5 light on `--hover` (computed from the tokens) | `--faint`, `--ok`, `--bad` | `#626469`, `#186a3b`, `#b02826` (all 4.8 or better) |

In the graph, an idle or skipped agent is now dimmed on its avatar only; its name and role use `--muted` and `--faint`.

## Not covered

- No `DESIGN.md` exists for `apps/web`; none was written.
- Light theme at desktop width and most screens at phone width were checked by script (contrast, overflow), not each by eye.
