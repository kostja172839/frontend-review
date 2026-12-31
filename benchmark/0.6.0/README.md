# A second pass over the same ten frontends

Frontend Review 0.6.0 produced **6 known false alarms, down from 16** in 0.5.0. That is a reduction of 10 signals, or **62.5%**, on these ten snapshots. All 54 previously confirmed signals, representing 30 distinct defects, remained in the reports. Two newly visible cases are unresolved.

[Minki Park’s comment on the first experiment](https://dev.to/__0479ba/my-frontend-review-tool-flagged-five-missing-controls-one-menu-brought-them-all-back-2ajb#comment-432o1) prompted three changes. We show both denominators, separate setup failures, and attach path evidence to mobile findings. `MOBILE_ACTION` is advisory even in strict mode. Every advisory still counts in this comparison.

| Measure | 0.5.0 | 0.6.0 |
| --- | ---: | ---: |
| All emitted signals | 98 | 90 |
| Confirmed (TP) | 54 | 54 |
| False alarms (FP) | 16 | 6 |
| Environment (ENV) | 20 | 20 |
| Unresolved (UNK) | 8 | 10 |
| Precision among decided signals | 54/70 = 77.1% | 54/60 = 90.0% |
| Confirmed share of all signals | 54/98 = 55.1% | 54/90 = 60.0% |
| Share with a TP or FP verdict | 70/98 = 71.4% | 60/90 = 66.7% |
| Distinct confirmed defects | 30 | 30 |

This is a repeat evaluation on a known sample. We used the first results to improve the rules. There is no independent holdout, list of missed defects or count of true negatives. We cannot estimate recall or the false positive rate. Some deployments are old. The results describe these snapshots only.

## Where the difference came from

Of the 98 original rows, 85 reappeared in 0.6.0. The other 13 were all false alarms.

- **Eight mobile actions had a path.** The checker saw five controls in draw.io after opening View and its panels, found two equivalent links in ngx-admin, and verified a forward and reverse scroll transition in reveal.js. Search now has a reproducible route through View → Shapes. The Help control also had a matching target in View itself. A matched path still needs an outcome check.
- **Four editor actions had an explicit limitation.** Mermaid Live Editor hid the editor pane and showed a mobile restriction. The report keeps these controls in `unresolved` with reason `hidden-mode`. It still flags the clipped Save action. The four restrictions do not count as recovered paths.
- **One separate failure check changed.** The HTTP 503 probe recognized the existing page-load error and refresh advice in draw.io.

The first five examples per route can change. In draw.io, **five different examples** filled the open slots. Manual inspection found three additional FPs and two UNKs. The net result is 16 − 13 + 3 = 6. If both new unknowns prove to be false alarms, the count would be 8, down 50% with the other verdicts fixed.

| New draw.io row | Verdict | What was verified at 390 CSS px |
| --- | --- | --- |
| 3 · Zoom | FP | Ctrl+0 opened Zoom in headless Edge. Entering 125 changed the sheet width from 826 to 1033 px. This verifies a keyboard route only. |
| 4 · Connection | UNK | On desktop, Link sets a default for future connections on an empty canvas. Format → Style exposed all eight choices for a selected connector. The equivalent preset before insertion remains unverified. |
| 5 · Waypoints | UNK | Horizontal can be preset on desktop. All nine options reappeared for an existing connector. The default-setting workflow remains unverified. |
| 6 · Draw | FP | Insert → Draw or X opened the drawing toolbox. |
| 7 · Layout | FP | Arrange → Layout exposed all 16 entries, including the same three initially disabled commands. |

For the two defaults, start with a blank document. Set the default if available, press D and Alt+Shift+Down, then Ctrl+Shift+E and Ctrl+E to inspect the new edge style. The desktop controls changed the resulting style. The six main menus, canvas context menu and Format → Style on the narrow empty canvas did not reveal the equivalent settings.

## Mobile findings

| MOBILE_ACTION | 0.5.0 | 0.6.0 |
| --- | ---: | ---: |
| Examples | 23 | 16 |
| TP / FP / UNK | 3 / 15 / 5 | 3 / 6 / 7 |
| Precision among decided examples | 3/18 = 16.7% | 3/9 = 33.3% |
| Confirmed share of all examples | 3/23 = 13.0% | 3/16 = 18.8% |

All six remaining false alarms come from this rule. Two ngx-admin carousel controls stayed unresolved by the scanner when lazy images were blocked during the offline probe. Manual testing had already verified alternate controls. The Vue Element Admin sign-in example is a demo placeholder. The other three are the new draw.io cases above. The three confirmed mobile signals cover two layout defects in Mermaid and RJSF. A narrow desktop viewport cannot establish touch accessibility.

## By snapshot

The last four columns refer to 0.6.0. The [original table](../README.md) links to the specific asset commits.

| Project | Signals before → after | FP before → after | TP | FP | ENV | UNK |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Mermaid Live Editor | 11 → 7 | 4 → 0 | 7 | 0 | 0 | 0 |
| ngx-admin | 18 → 16 | 4 → 2 | 12 | 2 | 1 | 1 |
| SVGOMG | 3 → 3 | 0 → 0 | 1 | 0 | 2 | 0 |
| RJSF Playground | 6 → 6 | 0 → 0 | 4 | 0 | 2 | 0 |
| JS Paint | 12 → 12 | 0 → 0 | 8 | 0 | 4 | 0 |
| WebGL Fluid Simulation | 9 → 9 | 0 → 0 | 8 | 0 | 1 | 0 |
| Web Maker | 13 → 13 | 0 → 0 | 6 | 0 | 2 | 5 |
| reveal.js | 10 → 9 | 1 → 0 | 3 | 0 | 6 | 0 |
| Vue Element Admin | 8 → 8 | 1 → 1 | 5 | 1 | 1 | 1 |
| draw.io | 8 → 7 | 6 → 3 | 0 | 3 | 1 | 3 |

## Recount the evidence

Run from the repository root with Node.js 20 or later.

```sh
node benchmark/count.mjs
node benchmark/0.6.0/count.mjs
```

[results.json](results.json) records the control and candidate, including engine hashes, job counts, check status, selectors, recovered paths and separate verdicts for new rows. Each non-null `originalIndex` refers to the same project in [labels.json](../labels.json). The script checks row identities and recomputes both sets of totals offline. Captions, local paths and screenshots are excluded.

The [locked revisions](../lock.json) and [original procedure](../README.md) apply. We verified the source, parent revision, browser assets, entry hashes and clean checkouts before and after each run. Each engine ran 30 jobs across ten projects, covering the browser at 1366 × 900 and 390 × 844, extended source checks and rollout checks. All emitted rows came from the browser runs. The production probes used no project-specific adapters. We used separate manual checks for adjudication.

A fresh 0.5.0 control reproduced the original totals and all 23 mobile identities. Repeated JS Paint dialogs changed the recorded widths of two image findings. We checked them against the same icon template and counted both in the original group. For the 0.6.0 comparison we carried over verdicts only on unique matches by project, check, code, route, widths, selector and keyboard step. All five unmatched rows were assessed separately. These are review judgments. No maintainer confirmation is implied.
