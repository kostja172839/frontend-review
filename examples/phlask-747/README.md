# PHLASK #747 · Open Search before testing About

The menu test passed before and after the [historical fix](https://github.com/phlask/phlask-map/pull/747). Adding one step exposed the difference. With Search open on the earlier build, Frontend Review 0.8.0 could open the menu at 390 px but could not activate About. The same sequence reached About on the patched build.

![Search covers About in the old toolbar. After the patch, About and Join the Team are visible.](illustration/PHLASK-747-comparison.png)

A [separate Playwright capture](illustration/capture.mjs) checked the center of the About button after opening Search and Menu. The [hit target](illustration/capture.json) changed from Search to About. Both views show the top 272 CSS pixels of a 390 × 844 mouse viewport at original scale.

| Sequence and revision | Desktop, 1366 px | Narrow, 390 px | Touch emulation, 390 px |
| --- | --- | --- | --- |
| Menu → About, before | 2/2 | 2/2 | 2/2 |
| Menu → About, after | 2/2 | 2/2 | 2/2 |
| Search → Menu → About, before | 2/2 | 0/2 | 0/2 |
| Search → Menu → About, after | 2/2 | 2/2 | 2/2 |

Each cell counts attempts that made a fresh About panel visible. All four failed attempts stopped at step 3 with `not-actionable`. The control starts from a fresh page. It does not show how to recover from an open Search field.

The [plan](flows.json) supplies both sequences explicitly. The automatic scan did not discover the sequence. The [recorded results](recorded.json) come from a local component test by the tool author. They do not establish current behavior on the live site or use by the PHLASK team.

## Try it locally

Use an empty disposable directory with Node 24, Git and pnpm 11. Copy the files in this folder there first. Review the build script, plan, checked-out code and CLI before running them. No accounts, API keys, live map or sample addresses are needed. Setup downloads code and tools.

~~~sh
git init upstream
git -C upstream remote add origin https://github.com/phlask/phlask-map.git
git -C upstream fetch --depth=1 --no-tags origin 573c1aad4be74fd2b8f03d9ef847498c52af1b89 9786bab86f08c9703f302e56ffc3434c914518e2
git -C upstream checkout --detach 9786bab86f08c9703f302e56ffc3434c914518e2
git clone --branch v0.8.0 --depth=1 https://github.com/kostja172839/frontend-review.git
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec playwright install chromium
~~~

For an existing Chromium-based browser, set `FR_CHROMIUM` to its executable and skip the last command. Run the following locally from the same directory.

~~~sh
node build.mjs
node compare.mjs
~~~

To reproduce the illustration as well, run `node illustration/capture.mjs` in your disposable copy after the build. It replaces that copy's comparison image and measurements.

If you already have the 0.8.0 checkout, skip the clone and use `node compare.mjs /path/to/frontend-review/frontend-review.mjs`. The comparison writes a new `results-*` directory. See `summary.json` for the attempts and the two HTML and JSON reports for every check. The wrapper reports completion separately from each CLI exit code. Both original CLI runs exited 1 for unrelated unnamed buttons (`BUTTON_NAME`). The mobile result changed from advisory to verified.

To inspect one build without the wrapper, set `FR_PLAYWRIGHT_ROOT` to the absolute path of this directory and run the CLI directly.

~~~sh
node frontend-review/frontend-review.mjs --repo before --all --auto --check browser --head-dist before --mobile-flows flows.json --lang en --out before-review.html --json
~~~

## What this checks

[build.mjs](build.mjs) loads both files changed by the patch, MobileHead and Overlay, from the [parent](https://github.com/phlask/phlask-map/tree/573c1aad4be74fd2b8f03d9ef847498c52af1b89) and [merged change](https://github.com/phlask/phlask-map/tree/9786bab86f08c9703f302e56ffc3434c914518e2). It uses the same shared components, styles and theme for both builds. The map, data access, unrelated dialogs and destination content are replaced by local stand-ins. Selecting About renders a test section marked `[data-panel=About]`. This verifies the menu selection only.

The recorded run used Node 24.24.0, pnpm 11.25.0, Playwright 1.62.1 and Edge 159.0.4402.78 on Windows. The desktop viewport was 1366 × 900. Both narrow profiles used 390 × 844. Every attempt used a fresh browser context. Fonts, browser behavior and build hashes can differ across machines.

The plan leaves core status and supported devices unspecified by the team, using `false` and `[]`. No physical phone was tested. The earlier failure warrants a closer look without blocking a release.

## Compare with your own checks

Before trying the example on a current change, record what your usual review already covers. For the full app, choose a real outcome selector and verify the Search and Menu selectors against your own build. Keep raw reports private. A useful note can be as short as the version tested, which sequence worked, and whether the extra check changed a decision. A duplicate check or an unsuccessful run is worth recording too.
