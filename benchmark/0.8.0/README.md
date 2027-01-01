# Frontend Review 0.8.0 on 30 saved revisions

1 January 2027 · [Discussion on DEV](https://dev.to/__0479ba/comment/43dgk) · [Mobile task guide](../../skills/frontend-review/references/mobile-flows.md)

The first run included browser, extended source and rollout checks. Some pages loaded differently during the concurrent run. For example, the desktop capture on the diagram editor still showed a splash. We kept the complete first pass and reran all 30 browser jobs in series after the test suite finished. The second comparison uses the 30 original browser reports as its baseline. No projects were swapped in or out.

| Run | Signals | TP | FP | ENV | Unknown | Distinct TP causes | Precision | TP / all |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0.7.0 baseline | 233 | 157 | 14 | 50 | 12 | 85 | 91.81% | 67.38% |
| 0.8.0 concurrent | 243 | 156 | 11 | 63 | 13 | 87 | 93.41% | 64.2% |
| 0.8.0 sequential browser | 230 | 154 | 14 | 50 | 12 | 85 | 91.67% | 66.96% |

The archive and both repeats cover known data. Timing changes which controls were present. In particular, three false alarms disappeared in the concurrent pass when the editor had no desktop controls. Do not credit missed coverage to the mobile decision rule. No team flow or physical-device evidence was supplied to any benchmark job. Both versions already treated MOBILE_ACTION as advisory. A higher precision on one pass would not demonstrate a reduction in false positives on new sites.

## Mobile paths in the sequential browser pass

Recorded 118 paths across 10 projects. The engine attempted 106 in new contexts and left 12 without a replay. The target passed both hit tests on 90 paths. Outcomes below are narrow window / mobile layout with touch emulation.

- inconclusive / inconclusive — 7
- inconclusive / reachable — 9
- reachable / reachable — 90

All 28 MOBILE_ACTION items remained advisory. Of these, 8 were supported, 13 disproved, 0 attributable to the environment and 7 unresolved. A target that received a hit is not proof of a completed task.

## Reproduce the counts

Run this command from the project root with Node.js 20 or newer. It checks both passes, the earlier labels, the mobile counts and the identities of the false positives. No dependencies or network access are required. [Method](METHOD.md) explains how observations were matched. The comparison files include per-project source and deployment IDs, counts, reasons and selector paths.

```sh
node benchmark/0.8.0/verify.mjs
```

For a deeper check, use the [release evidence](https://github.com/kostja172839/frontend-review/releases/tag/v0.8.0). Extract the archive and pass the directory containing `first/` and `sequential/` as the argument to the same command. This checks 180 raw reports in the first comparison and 60 in the second, reusing 30 baseline reports. The verifier recounts saved observations. It does not rebuild third-party applications or independently judge labels.

To inspect individual passes, run either command below.

```sh
node benchmark/0.8.0/count.mjs benchmark/0.8.0/first
node benchmark/0.8.0/count.mjs benchmark/0.8.0/sequential
```

The test suite includes an intentionally broken task with a synthetic QA record to exercise the blocking branch. That test makes no claim of physical testing. In a separate local exercise, adding a list item to Elm TodoMVC produced a visible list label in six out of six fresh contexts. The agent supplied a short JSON plan. This extra exercise is excluded from all counts above.

Two other exercises outside these totals show the difference between [replaying a recorded path with a separate Playwright test](drawio/README.md) and [checking a user-specified outcome with the CLI](../../examples/phlask-747/README.md).

## Coverage

The first pass skipped 174 of 180 source checks and all 30 additional rollout checks. The browser rerun skipped 351 of 630 checks. The source and published asset relationship is unverified for 12 projects. One entry screen per project was used. No estimate of missed defects, production adoption or performance on an unseen sample follows.

| Project | Deployment | 0.7.0 signals | 0.8.0 concurrent | 0.8.0 sequential | Serial TP / FP / ENV / UNK |
|---|---|---:|---:|---:|---|
| 2048 | [`478b6ec3`](https://github.com/gabrielecirulli/2048/tree/478b6ec346e3787f589e4af751378d06ded4cbbc) | 3 | 3 | 3 | 3 / 0 / 0 / 0 |
| Mermaid Live Editor | [`bd525173`](https://github.com/mermaid-js/mermaid-live-editor/tree/bd525173519b3cdaba18360ef1a7b15bd1fe9eef) | 7 | 7 | 7 | 7 / 0 / 0 / 0 |
| ngx-admin | [`5183d39b`](https://github.com/akveo/ngx-admin/tree/5183d39b7059e7c2615b00b17a796ba5eaee3efc) | 16 | 16 | 16 | 12 / 2 / 1 / 1 |
| SVGOMG | [`dbdb4822`](https://github.com/jakearchibald/svgomg/tree/dbdb48221e2c00718b8108ccd5b8b262c4deea9b) | 3 | 3 | 3 | 1 / 0 / 2 / 0 |
| RJSF Playground | [`6b845ae2`](https://github.com/rjsf-team/react-jsonschema-form/tree/6b845ae2bef7ff234842da63ed623aa55a17688e) | 6 | 6 | 6 | 4 / 0 / 2 / 0 |
| JS Paint | [`53be67ab`](https://github.com/1j01/jspaint/tree/53be67ab8c47cc0d2168899e7481bc04839c4c81) | 11 | 11 | 11 | 7 / 0 / 4 / 0 |
| WebGL Fluid Simulation | [`ab2a1eca`](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation/tree/ab2a1eca87ffe0104474b8631f768257e403c2aa) | 9 | 9 | 9 | 8 / 0 / 1 / 0 |
| Web Maker | [`2bb8ee85`](https://github.com/chinchang/web-maker/tree/2bb8ee852d733a88ec15d7b43c6ece2c91390612) | 13 | 13 | 13 | 6 / 0 / 2 / 5 |
| reveal.js | [`e240e175`](https://github.com/hakimel/reveal.js/tree/e240e175232fa2de660a02bc0d7bf5f655b159bb) | 9 | 9 | 9 | 3 / 0 / 6 / 0 |
| Vue Element Admin | [`9b5959ee`](https://github.com/PanJiaChen/vue-element-admin/tree/9b5959ee3502e4b3ab26843ff79befc8632b552f) | 8 | 8 | 8 | 5 / 1 / 1 / 1 |
| draw.io | [`c469b6c9`](https://github.com/jgraph/drawio/tree/c469b6c967fa21b18da2ceb4124e20587dcbdc23) | 7 | 2 | 7 | 0 / 3 / 1 / 3 |
| Ng-Matero | [`880b7f64`](https://github.com/ng-matero/ng-matero/tree/880b7f64cca44e25f9ffc688e35ec2f207613bac) | 1 | 1 | 1 | 0 / 0 / 1 / 0 |
| Vant | [`3aa29fb2`](https://github.com/youzan/vant/tree/3aa29fb2f340f5badc64431a1fa7dbb457c4f773) | 9 | 9 | 9 | 6 / 0 / 3 / 0 |
| daisyUI | [`d17af351`](https://github.com/saadeghi/daisyui/tree/d17af3519ffa7827b7f6d9e1fafb6fdb7896d695) | 14 | 14 | 14 | 1 / 5 / 8 / 0 |
| Elm TodoMVC | [`538dae22`](https://github.com/evancz/elm-todomvc/tree/538dae2218b295530940d6c37b976be497f65c4f) | 3 | 3 | 3 | 3 / 0 / 0 / 0 |
| React Data Grid | [`fd29fd1d`](https://github.com/adazzle/react-data-grid/tree/fd29fd1dd03ec7174b6f8d1062ef0810ad2d2617) | 12 | 8 | 12 | 12 / 0 / 0 / 0 |
| Redoc | [`69ffe096`](https://github.com/Redocly/redoc/tree/69ffe09680f1a4ae6be8be4be59c7c484acd4675) | 10 | 10 | 10 | 7 / 2 / 1 / 0 |
| PathFinding.js | [`2904a9af`](https://github.com/qiao/PathFinding.js/tree/2904a9afba483c02b5a61eb60fefd63e9b2db78c) | 7 | 7 | 7 | 7 / 0 / 0 / 0 |
| Piskel | [`f8c61cfe`](https://github.com/piskelapp/piskel/tree/f8c61cfe0c5487cb5604b18342d5e972f64766dc) | 12 | 9 | 9 | 9 / 0 / 0 / 0 |
| Flexbox Froggy | [`55fe4da7`](https://github.com/thomaspark/flexboxfroggy/tree/55fe4da753648364d70c4ef615e0bd92b0687798) | 11 | 11 | 11 | 7 / 0 / 3 / 1 |
| Emoji Searcher | [`21d467d6`](https://github.com/muan/emoji/tree/21d467d6b3aca82b24a6cb81cf3912990149e079) | 8 | 8 | 8 | 6 / 0 / 2 / 0 |
| NG-ALAIN | [`867d73f1`](https://github.com/ng-alain/ng-alain/tree/867d73f14555ecdc901551a4145fa33199170012) | 11 | 11 | 11 | 10 / 0 / 1 / 0 |
| jsdiff | [`695e2eee`](https://github.com/kpdecker/jsdiff/tree/695e2eeec19586dfa621354c17c1ffc6a613ac88) | 4 | 4 | 4 | 4 / 0 / 0 / 0 |
| SheetJS | [`6d651175`](https://github.com/SheetJS/sheetjs/tree/6d651175e4b8ec9929733a4ef3563590b8d79f65) | 8 | 8 | 8 | 7 / 0 / 1 / 0 |
| Cropper.js | [`2bb99c67`](https://github.com/fengyuanchen/cropperjs/tree/2bb99c67b24798cc53b0409d03bfcff6502d5642) | 1 | 1 | 1 | 0 / 0 / 1 / 0 |
| mdBook | [`e5cfc56d`](https://github.com/rust-lang/mdBook/tree/e5cfc56dd8c3a3845469f89f169dc368c7b25942) | 2 | 2 | 2 | 0 / 0 / 1 / 1 |
| Chartist | [`4d77caed`](https://github.com/chartist-js/chartist/tree/4d77caed2aefeb89386ade842b88216069ffeed6) | 9 | 9 | 9 | 5 / 0 / 4 / 0 |
| react-virtualized | [`c44e2df2`](https://github.com/bvaughn/react-virtualized/tree/c44e2df211b4e25eecb6317e5d0a00108285b3ff) | 10 | 10 | 10 | 7 / 1 / 2 / 0 |
| DeveloperFolio | [`cd938aa3`](https://github.com/saadpasta/developerFolio/tree/cd938aa3cb60ce5f27649fcc052c9bda3c97b40e) | 2 | 23 | 2 | 1 / 0 / 1 / 0 |
| Hextris | [`3f4847dc`](https://github.com/Hextris/hextris/tree/3f4847dc8fd7dab3d1c87e6324b9159d92fbd396) | 7 | 8 | 7 | 6 / 0 / 1 / 0 |

[First run notes](first/README.md) · [Sequential run notes](sequential/README.md)
