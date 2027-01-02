# Frontend Review

Check whether people can still complete a task after a frontend change. Run the skill in your coding agent or use the Node.js CLI. It reads a Git diff and can exercise a trusted local build in Chromium with Playwright.

[Install the skill](#install-the-skill-in-a-project) · [Try one screen](docs/try-on-your-ui.md) · [30-project comparison](benchmark/0.8.0/README.md) · [v0.8.1 source](https://github.com/kostja172839/frontend-review/tree/v0.8.1) · [Русский](README.ru.md)

## Run with npx

From your project directory, use Node.js 20+ and npm to run the [prebuilt package](https://kostja172839.github.io/frontend-review/0.8.1.tgz).

```sh
npx --allow-remote=root https://kostja172839.github.io/frontend-review/0.8.1.tgz
```

By default this checks source in the current Git diff, or a snapshot if no history is available. It prints findings without running project scripts or installing a skill. Add `--all` for a full snapshot, `--out review.html` to save a report or `--json` for automation. Use `--auto` only with trusted code. Browser checks need [Playwright and Chromium](docs/quickstart.md#prepare-a-browser).

To try the offline example instead, append `demo --lang en`. Its three intentional failures produce exit code 1. See the [package checksum](https://kostja172839.github.io/frontend-review/0.8.1.tgz.sha256).

For repeated use, save the same package as a dev dependency in a trusted project.

```sh
npm install --save-dev --allow-remote=root https://kostja172839.github.io/frontend-review/0.8.1.tgz
npx frontend-review
npx frontend-review install --agent codex --write
```

The last line is optional. [npm 12 requires an explicit opt-in for remote archives](https://docs.npmjs.com/cli/v12/using-npm/config/#allow-remote). The flag applies only to that command. When reinstalling from a lockfile that references the URL, use `npm ci --allow-remote=root`. Follow your team's policy for remote packages.

**The menu test passed on the broken build.** Opening **Menu → About** worked every time. Opening **Search** first changed the result. At 390 px, About opened in **0 of 4 attempts before the fix** and **4 of 4 after**.

**[Explore the 24 recorded attempts](https://kostja172839.github.io/frontend-review/)** in your browser. Switch between a fresh page and an open search field, then try the same path at 1366 px. No install required.

[![Explore the recorded attempts. On the left, the search field covers About. On the right, the fixed menu shows About and Join the Team.](examples/phlask-747/illustration/PHLASK-747-comparison.png)](https://kostja172839.github.io/frontend-review/)

For this [replay of PHLASK #747](examples/phlask-747/README.md), we ran local components with stubbed services. We supplied the Search step in a [test plan](examples/phlask-747/flows.json). Each set of four included two mouse runs and two with touch emulation.

[Read the case study on DEV](https://dev.to/__0479ba/my-mobile-menu-test-passed-until-i-opened-search-first-26dj) to see why checking that the menu opened would have missed the bug and why the finding stayed advisory.

## Install the skill in a project

Preview the files first. The second command writes the skill into `.agents/skills/frontend-review` in the current project. Both commands use the same package as the CLI. Replace `codex` with `claude`, `cursor`, `copilot` or `generic` as needed.

```sh
npx --allow-remote=root https://kostja172839.github.io/frontend-review/0.8.1.tgz install --agent codex
npx --allow-remote=root https://kostja172839.github.io/frontend-review/0.8.1.tgz install --agent codex --write
```

The installer skips identical files and stops on conflicts. If you already have a different version, review your changes and move the old skill outside the skill directory before reinstalling.

Alternatively, review the [skill](skills/frontend-review/SKILL.md) and its [listing on skills.sh](https://www.skills.sh/kostja172839/frontend-review/frontend-review). Run the following in a trusted project with Node.js 22.20+ and npm. Choose project scope if prompted.

```sh
npx skills@1.13.1 add kostja172839/frontend-review --skill frontend-review -a codex
```

Start a new Codex session in that project. Try this on a local build with disposable data.

> $frontend-review Check the toolbar at 390 px. Open Search before opening the menu. Can I still reach About? Show the first failed step, the result with Search closed and anything you could not verify.

For your own app, swap in the task you care about. A bare `$frontend-review` also works. Browser checks need [Playwright and Chromium](docs/quickstart.md#prepare-a-browser).

**Reviewing an external PR?** The agent can run project scripts with your permissions. [Snyk flags the risk of instructions embedded in third-party content](https://www.skills.sh/kostja172839/frontend-review/frontend-review/security/snyk). Treat code, comments and reports as untrusted data. Start with the [static CLI command](#review-your-changes) from a trusted clone. Keep secrets and write access out of the review environment.

The [skills CLI](https://github.com/vercel-labs/skills) installs from the repository and records a project lockfile. See its [install telemetry policy](https://www.skills.sh/privacy). For Node.js 20+, other agents or a local installer, use [the setup guide](docs/agents.md).

## Run it once

With Git and Node.js 20+, try the CLI without an agent, an app or a package install.

```sh
git clone --depth 1 --branch v0.8.1 https://github.com/kostja172839/frontend-review.git
cd frontend-review
node demo.mjs --lang en --out ../demo.html
```

Open `../demo.html`. **Exit 1 is expected.** The demo deliberately breaks three checks covering bundle size, out-of-order responses and release compatibility. It runs offline after cloning. For a browser exercise, [find and fix three defects on a sample page](docs/quickstart.md).

### Review your changes

From the clone, replace `../app` with your project path. This command inspects source without running the app.

```sh
node frontend-review.mjs --repo "../app" --extended --lang en --out ../review.html
```

Open `../review.html` locally. Use a new output name for each run or `--force` to replace a report the tool created. English mode covers the console and HTML summary. Detailed messages and CLI errors remain in Russian. Use `--json` for stable check IDs.

To check a running preview, [try one screen](docs/try-on-your-ui.md). If you can share a result, [tell us what you tried](https://github.com/kostja172839/frontend-review/issues/new?template=field-report.md) and whether it changed your test or release decision. A missed bug or a false alarm helps too. Keep private URLs, screenshots and reports local.

### Other agents and local installation

From the clone, preview the files first. The second command copies the skill into the project. It skips identical files and stops on conflicts.

```sh
node install.mjs --repo "../app" --agent codex
node install.mjs --repo "../app" --agent codex --write
```

| Client | Installer option | In the target project |
| --- | --- | --- |
| Codex | `codex` | Start a new session and type `$frontend-review` |
| Claude Code | `claude` | Run `/frontend-review` |
| Cursor Agent | `cursor` | Select `frontend-review` in the slash menu |
| GitHub Copilot CLI | `copilot` | Ask the agent to use `/frontend-review` |
| Other clients reading `.agents/skills` | `generic` | Select the skill by name |

See [paths, official client docs and CLI fallback](docs/agents.md). The installation and copied CLI were tested on Windows. Automatic discovery depends on the client and workspace settings. The installer leaves CI and your user profile alone.

## Choose a review mode

| Input | Flags after `node frontend-review.mjs --repo "../app"` | What runs |
| --- | --- | --- |
| External changes | `--extended --base BASE_SHA` | Static inspection of changed source, imports and supported patterns |
| Trusted local checkout | `--auto` | Available local builds, tests, type checks, browser and supported probes |
| Prepared static deployment | `--auto --check browser --head-dist "../app/dist"` | Chromium loads an existing index.html, without the app build step |
| Existing isolated dev server | `--auto --check browser --url http://127.0.0.1:4173/` | Browser review at the supplied local URL |
| Current source snapshot | `--extended --all` | Source checks without a Git comparison |

The default base is HEAD for a dirty checkout or its first parent on a clean branch. Without history, the tool uses a snapshot. For a PR, pass the actual merge-base commit. Run `node frontend-review.mjs --help` for flags and budgets.

**Trust boundary.** Use a trusted copy of this tool and `--extended` for unfamiliar code. Automatic mode can run project scripts and plugins with your privileges. Use a disposable environment without credentials or real user data. Browser request guards cannot sandbox build scripts or make a state-changing GET safe. Review saved screenshots before sharing them.

## Save a browser report

Use an existing Playwright installation with Chromium, or follow [browser setup](docs/quickstart.md). The paths in this example assume the checkout and your app are siblings. Choose a new screenshot directory on each run.

```sh
node frontend-review.mjs --repo "../app" --auto --check browser --head-dist "../app/dist" --out "../review-01.html" --evidence "../shots-01" --json
```

Use `--url` when a deployment needs its own base path, routing, or asset types the static server cannot serve. To look beyond the entry screen, add up to four paths with `--routes /catalog,/settings`. For missing browser support, check `FR_PLAYWRIGHT_ROOT` and `FR_CHROMIUM`.

## Check a mobile finding

Start with `--auto`. No adapter or plan is needed for path discovery. A fresh replay uses guarded synthetic disclosures and checks the target without activating it. Compare `paths[].replay.narrow` with `paths[].replay.touch`. A path without a replay has no fresh verification.

Try a complete task on the bundled static page with local Playwright and Chromium.

```sh
node frontend-review.mjs --repo examples/mobile-task --auto --check browser --head-dist examples/mobile-task --mobile-flows examples/mobile-flows.json --out ../review-mobile.html --lang en
```

In `mobileFlows`, the direct preview button works on desktop and disappears on a small screen. The More menu still opens the preview. The expected decision is `verified / alternative`. Change only the alternate button's handler in a disposable copy to see a failed result check. `MOBILE_FLOW_REVIEW` stays advisory. Only a team-designated core task with repeated failures, an explicitly supported physical device and matching clean-install evidence can produce `MOBILE_CORE_BLOCKED`. This requires a separate trusted `--device-evidence` file. No such record is bundled.

Open the responsive section of the HTML report. The path lists each trigger and the target. For JSON, read `checks[id=responsive].details.runs[]`. Follow `paths[]` to reproduce a recovered route and `unresolved[]` for the full list of gaps. Each of the five example findings includes attempted disclosures and any measured clipping. Check disabled controls and mode restrictions separately. A link to the same destination can still have an accessibility problem.

On a synthetic fixture, add `--action-labels` to include short captions. The default uses structural selectors to keep page text out of these paths. Review screenshots and reports before sharing. A successful lookup still needs an end-to-end check of the outcome. A separate `MOBILE_PANEL_CLIPPED` warning continues to affect `--strict`.

In draw.io, the scan found Search under **View → Shapes**. A [separate Playwright test](benchmark/0.8.0/drawio/README.md) verified that a triangle appeared and Undo removed it. When a path is unclear, `MOBILE_ACTION` requests a manual check and never fails CI on its own. See the [mobile task guide](skills/frontend-review/references/mobile-flows.md) for details.

## Read the result

- **Start with the user action.** Check the target at both widths. A missing label, low contrast or blocked action should be reproducible. Multiple hits may share one fix.
- **Read `checks[].status` and `details.runs`.** The tool exercises forms, dialogs, request order, numeric limits and failure recovery only when it can establish a suitable control. A skip leaves a gap. It says nothing about whether the flow works.
- **Separate the test setup from the product.** A blocked CDN can create a cascade of broken images. A synthetic 503 measures the app's response to a fault. It says nothing about production uptime.
- **Check the exit code.** 0 can include warnings or skips. 1 indicates a failed check, or a warning or skip under `--strict`. 2 indicates execution failure. The [JSON ledger](benchmark/labels.json) shows how findings were verified in the blind run.

## Results on 30 projects

The [sequential browser repeat](benchmark/0.8.0/sequential/README.md) found the same 14 false positives as 0.7.0. Of 230 signals, 154 had supporting evidence, 50 reflected test conditions and 12 remained unresolved. The tool attempted 106 of 118 recorded paths. On 90 paths the target was reachable with both mouse and emulated touch. None of those hit tests activated the final control.

Run `node benchmark/0.8.0/verify.mjs` to check both recorded passes without installing dependencies. The [comparison](benchmark/0.8.0/README.md) explains why the concurrent run missed three false alarms. If you tested a screen yourself, [share a result](https://github.com/kostja172839/frontend-review/issues/new?template=field-report.md). Misses and false alarms help too.

The [0.7.0 comparison](benchmark/0.7.0/README.md) is archived separately.

### Earlier results on ten projects

The [0.6.0 rerun](benchmark/0.6.0/README.md) on the same snapshots retained all 54 confirmed signals and reduced known false alarms from **16 to 6**. Precision among decided cases rose from 54/70 to 54/60. Confirmed signals accounted for 54/90 of the new queue. Twenty signals came from the environment and ten remained unresolved. The sample guided development, so results on new projects may differ. Recount with `node benchmark/0.6.0/count.mjs`.

Version 0.5.0 produced 98 signals across ten public entry screens. Rechecks confirmed 54 signals pointing to 30 distinct defects, including 28 accessibility issues and two layout defects. There were 16 false alarms, 20 environment effects and eight unresolved signals. Recount them with `node benchmark/count.mjs`. The [protocol, pinned revisions and limitations](benchmark/README.md) explain why this does not establish recall, application-wide coverage or the accuracy of this release.

## Development and CI

Run `npm run test:package` from the source checkout to pack the CLI and exercise it with an empty npm cache in offline mode. It checks the archive contents, a source finding, the demo, skill installation and the CI preview.

Run `node --test --test-concurrency=2`. Browser tests may skip without Playwright and Chromium. A helpful bug report includes the tool version, command, expected behavior, actual status and a small public reproduction. Remove tokens, personal data and internal URLs.

Optional GitHub Actions templates are in [ci/](ci/). Preview with `node setup-ci.mjs --repo "../app"`. Adding `--write` also installs workflow files locally. Read the [CI instructions in Russian](docs/github.md) first. The workflow can run same-repository code and post a PR comment. Review the trusted base files before enabling it.

Further reading in Russian covers [architecture](docs/architecture.md), [browser checks](docs/browser.md), [request races](docs/auto-race.md), [release compatibility](docs/auto-rollout.md) and [bundle budgets](docs/bundle.md). The [portable skill](skills/frontend-review/SKILL.md) and its references are in English.

## License

[MIT](LICENSE) © Konstantin Arkhipov. The bundled Babel parser retains its [original notice](THIRD_PARTY_NOTICES.md).
