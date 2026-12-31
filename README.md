# Frontend Review

An agent skill and a Node.js CLI for reviewing frontend changes. It reads a Git diff and, when you give it a trusted build, opens the app in Chromium. A report tells you how to reproduce a problem, which element or source file to inspect, and what the checks skipped.

[Русская инструкция](README.ru.md) · [Try a broken page](docs/quickstart.md) · [Agent setup](docs/agents.md) · [Results on ten projects](benchmark/README.md)

Search disappeared from the toolbar at 390 px. Could a user still find it? In our [repeat run](benchmark/0.6.0/README.md) the checker opened **View → Shapes** and located Search. The report now shows how to follow that path. If access remains uncertain, `MOBILE_ACTION` asks for a manual check and never fails CI on its own.

## Run it once

You need Node.js 20+ and Git. The source checks include their parser. No package install is required for these two commands.

```sh
git clone https://github.com/kostja172839/frontend-review.git
cd frontend-review
node frontend-review.mjs --repo "../app" --extended --out "../review.html"
```

Replace `../app` with a path to your existing project. Open `../review.html` locally. Change the output path on subsequent runs or use `--force` to replace a report the tool created. Add `--json` to print machine-readable results to stdout. The CLI currently explains findings in Russian. Check IDs and JSON keys are in English. The agent can summarize them in your language.

Want to try it without an app? Run `node demo.mjs` for three synthetic failures. Exit code 1 is expected. For the browser, follow the [three-defect exercise](docs/quickstart.md) to compare a page before and after a fix.

## Install the skill in a project

Run these commands from this checkout. The first previews the changes. The second copies the self-contained skill into the target project. The installer skips identical files and stops on conflicts.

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

A useful review request is “Review the filter changes against the merge base. At 390 px, check whether I can clear the filter. Show the control run and the failed request separately.” A bare skill invocation also works. No application adapter is required for the built-in checks.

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

Open the responsive section of the HTML report. The path lists each trigger and the target. For JSON, read `checks[id=responsive].details.runs[]`. Follow `paths[]` to reproduce a recovered route and `unresolved[]` for the full list of gaps. Each of the five example findings includes attempted disclosures and any measured clipping. Check disabled controls and mode restrictions separately. A link to the same destination can still have an accessibility problem.

On a synthetic fixture, add `--action-labels` to include short captions. The default uses structural selectors to keep page text out of these paths. Review screenshots and reports before sharing. A successful lookup still needs an end-to-end check of the outcome. A separate `MOBILE_PANEL_CLIPPED` warning continues to affect `--strict`.

## Read the result

- **Start with the user action.** Check the target at both widths. A missing label, low contrast or blocked action should be reproducible. Multiple hits may share one fix.
- **Read `checks[].status` and `details.runs`.** The tool exercises forms, dialogs, request order, numeric limits and failure recovery only when it can establish a suitable control. A skip leaves a gap. It says nothing about whether the flow works.
- **Separate the test setup from the product.** A blocked CDN can create a cascade of broken images. A synthetic 503 measures the app's response to a fault. It says nothing about production uptime.
- **Check the exit code.** 0 can include warnings or skips. 1 indicates a failed check, or a warning or skip under `--strict`. 2 indicates execution failure. The [JSON ledger](benchmark/labels.json) shows how findings were verified in the blind run.

## Results on ten projects

The [0.6.0 rerun](benchmark/0.6.0/README.md) on the same snapshots retained all 54 confirmed signals and reduced known false alarms from **16 to 6**. Precision among decided cases rose from 54/70 to 54/60. Confirmed signals accounted for 54/90 of the new queue. Twenty signals came from the environment and ten remained unresolved. The sample guided development, so results on new projects may differ. Recount with `node benchmark/0.6.0/count.mjs`.

Version 0.5.0 produced 98 signals across ten public entry screens. Rechecks confirmed 54 signals pointing to 30 distinct defects, including 28 accessibility issues and two layout defects. There were 16 false alarms, 20 environment effects and eight unresolved signals. Recount them with `node benchmark/count.mjs`. The [protocol, pinned revisions and limitations](benchmark/README.md) explain why this does not establish recall, application-wide coverage or the accuracy of this release.

## Development and CI

Run `node --test --test-concurrency=2`. Browser tests may skip without Playwright and Chromium. A helpful bug report includes the tool version, command, expected behavior, actual status and a small public reproduction. Remove tokens, personal data and internal URLs.

Optional GitHub Actions templates are in [ci/](ci/). Preview with `node setup-ci.mjs --repo "../app"`. Adding `--write` also installs workflow files locally. Read the [CI instructions in Russian](docs/github.md) first. The workflow can run same-repository code and post a PR comment. Review the trusted base files before enabling it.

Further reading in Russian covers [architecture](docs/architecture.md), [browser checks](docs/browser.md), [request races](docs/auto-race.md), [release compatibility](docs/auto-rollout.md) and [bundle budgets](docs/bundle.md). The [portable skill](skills/frontend-review/SKILL.md) and its references are in English.

## License

[MIT](LICENSE) © Konstantin Arkhipov. The bundled Babel parser retains its [original notice](THIRD_PARTY_NOTICES.md).
