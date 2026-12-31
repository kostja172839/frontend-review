# Blind review of ten open-source frontends

For the same ten snapshots with the revised mobile checks, see the [0.6.0 paired rerun](0.6.0/README.md). The original labels and totals below remain unchanged.

Frontend Review **0.5.0** raised 98 signals on ten entry screens. Reproduction and inspection confirmed 54 signals pointing to **30 distinct defects** across nine projects. Of those defects, **28 involved accessibility and 2 involved layout**. This run confirmed no separate functional defect. It gives little evidence about business flows beyond the first screen.

Of the remaining signals, 16 were false alarms, 20 came from the environment and 8 remained unresolved. Signal precision was **54 / 70 = 77.1%** among signals with a TP or FP verdict. Those verdicts covered **70 / 98 = 71.4%** of all signals. We have no inventory of missed defects or true negatives, so we cannot estimate recall or the false positive rate.

## Recount the results

The [original JSON reports](reports.json) include the initial browser run and both static runs for each project. The count script checks the signal IDs, selectors, messages and widths against those reports. Follow-up diagnoses stay outside the totals.

To reconstruct the exact skill, run `node benchmark/export-skill.mjs ../review-0.5.0` from the repository root with a fresh destination. The script combines unchanged files with [archived originals](original/) and checks every SHA-256 digest before writing. Run `node ../review-0.5.0/scripts/frontend-review.mjs --version` to verify it. Use that entry point in place of the current CLI when repeating the experiment.

From the repository root, run the following command with Node.js 20 or newer. It reads local JSON files and needs no browser, network or package installation.

```sh
node benchmark/count.mjs
```

The script validates project identities and signal numbering against [lock.json](lock.json), recomputes counts from [labels.json](labels.json) and checks them against [summary.json](summary.json). It prints the rule breakdown and every confirmed group with its original signal numbers. A mismatch exits with an error. For a spreadsheet, use [labels.csv](labels.csv). The evidence notes and proposed fixes are in Russian.

One signal is one entry in `checks[].findings[]`. A row can already cover both widths. Each confirmed group combines signals in the same project that share a component and a fix. We deduplicate by `(key, group)` among TP rows. A group can appear under multiple rules, so adding the per-rule group counts will overcount defects.

| Browser build commit | Commit date | Stars at selection | Signals | Groups | TP | FP | ENV | UNK |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Mermaid Live Editor](https://github.com/mermaid-js/mermaid-live-editor/commit/bd525173519b3cdaba18360ef1a7b15bd1fe9eef) | 2025-03-15 | 6,974 | 11 | 6 | 7 | 4 | 0 | 0 |
| [ngx-admin](https://github.com/akveo/ngx-admin/commit/5183d39b7059e7c2615b00b17a796ba5eaee3efc) | 2024-09-25 | 25,647 | 18 | 7 | 12 | 4 | 1 | 1 |
| [SVGOMG](https://github.com/jakearchibald/svgomg/commit/dbdb48221e2c00718b8108ccd5b8b262c4deea9b) | 2025-09-29 | 6,215 | 3 | 1 | 1 | 0 | 2 | 0 |
| [RJSF Playground](https://github.com/rjsf-team/react-jsonschema-form/commit/6b845ae2bef7ff234842da63ed623aa55a17688e) † | 2026-12-17 | 15,957 | 6 | 2 | 4 | 0 | 2 | 0 |
| [JS Paint](https://github.com/1j01/jspaint/commit/53be67ab8c47cc0d2168899e7481bc04839c4c81) | 2026-04-09 | 7,949 | 12 | 2 | 8 | 0 | 4 | 0 |
| [WebGL Fluid Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation/commit/ab2a1eca87ffe0104474b8631f768257e403c2aa) | 2020-03-31 | 17,116 | 9 | 3 | 8 | 0 | 1 | 0 |
| [Web Maker](https://github.com/chinchang/web-maker/commit/2bb8ee852d733a88ec15d7b43c6ece2c91390612) † | 2022-02-23 | 2,706 | 13 | 3 | 6 | 0 | 2 | 5 |
| [reveal.js](https://github.com/hakimel/reveal.js/commit/e240e175232fa2de660a02bc0d7bf5f655b159bb) | 2026-09-30 | 72,838 | 10 | 2 | 3 | 1 | 6 | 0 |
| [Vue Element Admin](https://github.com/PanJiaChen/vue-element-admin/commit/9b5959ee3502e4b3ab26843ff79befc8632b552f) † | 2020-09-07 | 90,009 | 8 | 4 | 5 | 1 | 1 | 1 |
| [draw.io](https://github.com/jgraph/drawio/commit/c469b6c967fa21b18da2ceb4124e20587dcbdc23) | 2026-12-29 | 10,128 | 8 | 0 | 0 | 6 | 1 | 1 |
| **Total** | | | **98** | **30** | **54** | **16** | **20** | **8** |

† For RJSF, Web Maker and Vue Element Admin the deployed files could not be tied to a specific source revision. The source comparison uses the branch tip recorded at selection. The links point to the **browser assets** actually inspected. Some deployments are several years old. These findings apply to those snapshots.

## Protocol and limits

We selected a nonrandom sample of open-source projects with at least 1,000 GitHub stars and ready-to-serve browser assets. We froze the projects, engine hashes and scoring rules before review. No projects were replaced after seeing results. We did no project-specific training, tuning, adapter writing or issue lookup. The blind step covered automatic detection. Follow-up inspection used the reported elements and source where relevant. These are review judgments without upstream maintainer confirmation.

| Verdict | Evidence required |
| --- | --- |
| TP | A reproduced defect or a verified accessibility or markup error, with a proposed fix. |
| FP | A working alternative, expected behavior or a measurable counterexample. |
| ENV | The isolated setup explains the signal, such as a blocked CDN or a missing media response. |
| UNK | Evidence was insufficient to tell, including subjective cases and unavailable baseline actions. |

**The main source of noise was `MOBILE_ACTION`.** Of 23 signals, 3 were confirmed, 15 were false alarms and 5 remained unresolved. The 3 confirmed signals belong to 2 layout defects. A missing desktop label alone cannot establish that an action is lost on a smaller screen.

- **RJSF Playground.** In an ordinary 390 CSS pixel viewport, two fixed drawers overlapped. They blocked the Light and Dark buttons throughout the 453 px horizontal scroll range. The overflow and both inaccessible actions count as one layout defect. In separate touch emulation the layout viewport was 843 px wide and the visible area was 390 px. Both buttons worked after scrolling horizontally to 288 px. The finding is specific to the narrow layout.
- **JS Paint.** The static host did not serve the WAV file. Serving the same files normally cleared the startup errors. A separate experiment returning HTTP 503 or 404 for the audio request triggered a cascade of dialogs. This conditional failure is outside the main count. The unnamed dialog icon also reproduced with an invalid PNG under normal hosting, so its repeated instances count as one accessibility defect.

Passes and skips contribute no signals. The coverage table counts projects where a check ran. The recount can cross-check that table against per-project metadata. It cannot reconstruct skipped checks, screenshots or the underlying browser observations from labels alone.

## Repeat the measurements

The original run used **0.5.0**. The **0.5.1** release adds installation support for more agents and excludes installed skill copies from project discovery. The published counts belong to the earlier run. For an exact engine match, compare the skill files with `engine_sha256` in the lock. Browser versions, fonts, timing and locally served resources can also affect a repeat run.

1. For each project, prepare a clean source checkout at `source` with its first parent `base` available. Prepare the browser files separately at `asset`. The web root is the asset checkout plus `subpath`, including `app/` for Web Maker and `src/main/webapp/` for draw.io. Verify the SHA-256 of `entry` under that root against `entryHash`. The lock's `root` values describe the original folder layout.
2. Run the source comparison separately. Replace the uppercase placeholders with the project's paths and pinned SHA. Both passes below emitted no findings. Only Web Maker ran the interaction and state checks in the extended pass. All other projects skipped every source check. This leaves most source changes unassessed.

   ```sh
   node frontend-review.mjs --repo "SOURCE_DIR" --base BASE_SHA --extended --json
   node frontend-review.mjs --repo "SOURCE_DIR" --base BASE_SHA --extended --check rollout --json
   ```

3. Run browser checks **only in a disposable, isolated environment** with a trusted Playwright installation, no credentials and outbound traffic blocked. The original run used headless Microsoft Edge through Playwright, reduced motion and fresh contexts at 390 × 844 and 1366 × 900. External requests and service workers were blocked. Use one entry screen and keep reports outside the checkout. For Mermaid, SVGOMG, RJSF, JS Paint, WebGL Fluid Simulation and Web Maker, use the following command.

   ```sh
   node frontend-review.mjs --repo "SOURCE_DIR" --base BASE_SHA --auto --check browser --head-dist "WEB_ROOT" --json
   ```

4. For the other four projects, mount the prepared web root on a read-only loopback server that permits only GET and HEAD. Use the actual local port and entry path in the URL. The example uses ngx-admin.

   | Project | Web root mounted at | Entry URL path |
   | --- | --- | --- |
   | draw.io | `/` | `/` |
   | Vue Element Admin | `/vue-element-admin/` | `/vue-element-admin/` |
   | ngx-admin | `/ngx-admin/` | `/ngx-admin/` |
   | reveal.js | `/` | `/demo.html` |

   ```sh
   node frontend-review.mjs --repo "SOURCE_DIR" --base BASE_SHA --auto --check browser --url http://127.0.0.1:8080/ngx-admin/ --json
   ```

5. Save the original JSON before investigating signals. Optional `--out` and `--evidence` paths should be fresh and outside the checkout. Preserve the initial signal list when correcting a hosting problem or reproducing a failure. Record follow-up discoveries separately. A zero exit code may still include warnings and skips.
