# Can I still add a triangle in draw.io?

**Yes.** On this [draw.io snapshot](https://github.com/jgraph/drawio/tree/c469b6c967fa21b18da2ceb4124e20587dcbdc23), the narrow layout hid the shape library. Following View → Shapes brought search back. Selecting Triangle added a visible shape to the canvas. Undo removed it.

This follow-up to [Minki Park’s DEV comment](https://dev.to/__0479ba/my-frontend-review-tool-flagged-five-missing-controls-one-menu-brought-them-all-back-2ajb#comment-43acc) checks one task. It gives no reason to block a release for this path. No other draw.io flow was assessed.

## What happened on January 1, 2027

| Browser window | Start | Search path | Insert and undo |
|---|---|---|---|
| 1366 × 900, mouse | Field reachable | Search directly | 2/2 |
| 390 × 844, mouse | Field inaccessible at its center | View → Shapes → Search | 2/2 |
| 390 × 844, touch emulation | Field inaccessible at its center | View → Shapes → Search | 2/2 |

| Start at 390 px | Open View | Select Triangle |
|---|---|---|
| ![Empty canvas](recorded/narrow-initial.png) | ![The Shapes option in View](recorded/narrow-menu.png) | ![Triangle on the canvas](recorded/narrow-inserted.png) |

Frontend Review 0.7.0 recorded the menu path in a local run. [route.json](route.json) contains the original selectors. A separate Playwright test followed those selectors on each narrow run, filled in “triangle”, pressed Enter and picked the Triangle result. It checked the visible geometry of a new triangular SVG path and waited for the path to disappear after Undo. All four narrow runs used the saved selectors for all three steps. [Recorded measurements](recorded/results.json).

The [touch capture](recorded/touch-inserted.png) still shows search suggestions after insertion. They did not prevent Undo. We used simulated taps, programmatic text entry and Enter. No phone keyboard or physical device was tested.

## Reproduce locally

Review the script first. Use a disposable environment without credentials. The setup requires Node 24, Git, Playwright and a Chromium browser. From the extracted kit directory run the following commands.

~~~sh
git clone --filter=blob:none --no-checkout https://github.com/jgraph/drawio.git drawio
git -C drawio checkout --detach c469b6c967fa21b18da2ceb4124e20587dcbdc23
npm install --no-save --package-lock=false --ignore-scripts playwright@1.62.1
npx playwright install chromium
node replay.mjs drawio
~~~

For an existing browser, skip the browser installation and set FR_CHROMIUM to the full executable path. The recorded runs used headless Edge 159.0.4402.78 on Windows. The script serves local files through Playwright interception. It blocks external requests, including a Google API script. Each run starts with empty browser storage. A new browser context does not establish a clean installation on a supported physical device.

Compare the new trial directory with recorded/. Check that every savedSelector field is true before crediting the saved path. A changed selector alone calls for manual inspection. No one from the draw.io team participated in this local replay.
