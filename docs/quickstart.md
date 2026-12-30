# Your first frontend review

Find three defects in a [pickup note](../examples/first-review/index.html), fix them, then compare the results. The example is a single HTML file with inline CSS. It needs no build, development server, API or project dependencies.

## Prepare a browser

Run the commands from the root of your clone with Node.js 20 or newer. Browser checks need a trusted Playwright installation and a Chromium browser. If you already have both, skip the installation step.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
```

If Playwright lives in a separate trusted workspace, set `FR_PLAYWRIGHT_ROOT` to the directory containing its `node_modules`. You can also set `FR_CHROMIUM` to an existing browser executable.

## Run the sample

```sh
node frontend-review.mjs --repo examples/first-review --all --auto --check browser --head-dist examples/first-review --out ../first-review.html --evidence ../first-review-shots
```

**Expect exit code 1.** The page has deliberate errors. Open `../first-review.html` and compare `start-390.png` with `start-1366.png` in `../first-review-shots/`. Both outputs are next to your clone. Use fresh output names for each run.

`--all` selects the sample snapshot regardless of Git history. `--head-dist` points the browser at its ready-to-load files. `--check browser` limits the run to browser checks. Use this mode on trusted content in an isolated environment.

## Read the findings

| Code | What to verify | Edit in `examples/first-review/index.html` |
| --- | --- | --- |
| `HORIZONTAL_SCROLL` | At 390 px the right edge of the card extends past the screen. The page overflows by 106 CSS pixels. | In `main`, change `width: 480px` to `width: min(100%, 480px)`. |
| `FIELD_NAME` | The note field has a visible caption but an empty accessible name. The hint supplies a description only. | Replace the caption span with `<label for="note">Note for the driver</label>`. |
| `LOW_CONTRAST` | The 16 px hint is light gray on white. The report shows a ratio of 2.84 to 1, below the 4.5 to 1 threshold. | In `#hint`, change `#999999` to `#52616b`. |

A single finding can cover both widths. The sample has no dialogs or network flows, so those checks should be skipped. For automation, add `--json` to the command and read `checks[].findings[]` and each check's `status`.

## Verify the edits

```sh
node frontend-review.mjs --repo examples/first-review --all --auto --check browser --head-dist examples/first-review --out ../first-review-fixed.html --evidence ../first-review-fixed-shots
```

Expect exit code 0 and a pass for `layout`, `names` and `contrast`. Check those statuses even when the command succeeds. A missing browser can cause a skip, and warnings alone allow exit code 0. Exit code 2 indicates a command or execution error.

## Try a source review

For a read-only review of a project's changes, start with the following command and replace `../app` with the repository directory.

```sh
node frontend-review.mjs --repo ../app --extended
```

This mode inspects source and Git history without executing application code. It can run without Playwright. On the HTML sample alone the source rules skip, since the three observations require a rendered page.
