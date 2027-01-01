# Frontend Review 0.7.0 on 30 saved revisions

31 December 2026 · [Machine-readable comparison](comparison.json)

| Projects | Version | Signals | TP | FP | ENV | Unknown | Distinct TP groups | Precision |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| First 10 | 0.6.0 | 90 | 54 | 6 | 20 | 10 | 30 | 90.00% |
| First 10 | 0.7.0 | 89 | 53 | 6 | 20 | 10 | 30 | 89.83% |
| Next 20 | 0.6.0 | 170 | 101 | 37 | 30 | 2 | 55 | 73.19% |
| Next 20 | 0.7.0 | 144 | 104 | 8 | 30 | 2 | 55 | 92.86% |
| All 30 | 0.6.0 | 260 | 155 | 43 | 50 | 12 | 85 | 78.28% |
| All 30 | 0.7.0 | 233 | 157 | 14 | 50 | 12 | 85 | 91.81% |

Run `node benchmark/0.7.0/count.mjs` with Node 20+ from the repository. In the separate evidence bundle run `node count.mjs` to verify the 180 raw reports as well. The comparison stores check outcomes, source and asset revisions, group identifiers, hashes and the adjudication rationale in Russian.

## Protocol

The two public static-site cohorts are development data. This paired test measures changes to the review queue on known examples. No estimate of recall, true-negative rate or expected production precision is possible. Only one entry per site was used. A demo is not representative of the whole codebase. Twelve asset revisions have no verified link to the source revision. Current-source patch review is separate from this benchmark.

Each version uses the same source, first parent and prebuilt assets per project. The browser probes ran in headless Edge at 1366 × 900 and 390 × 844 CSS pixels in separate profiles. Hosts served local files or read-only loopback pages with external requests restricted. The other modes were `--extended` and `--extended --check rollout`. No project adapters were added. All 233 signals came from the browser. Six of 180 source checks ran and the 30 additional rollout checks all skipped. A skipped check is a coverage gap.

A signal is a single findings entry after the scanner's width folding. We include all severities and advisories, including those that cannot fail CI. TP means supported under the test conditions. FP means an expected interaction, working alternative or disproved observation. ENV denotes a harness limitation and UNK insufficient evidence. Precision is TP / (TP + FP). TP / all was 59.6% and became 67.4%. The 85 groups represent reviewed causes within a project. Automatic structural groups in the CLI serve navigation and are separate.

214 observations matched uniquely on project, mode, check, code, route, widths, selector, location, keyboard step, geometry class and severity. Their prior labels carried forward. Nineteen rows were reviewed separately, including changes in widths, virtualized positions and the next examples exposed by the five-item mobile cap. Of the 43 earlier false alarms, 35 lost their exact match. Six new examples were false alarms. Net reduction was 29. Fluctuations in dialog counts, page timing and randomized lists change individual positions. 144 of 155 TP signals matched exactly. Rechecking the remaining cases preserved the same set of 85 distinct causes.

## What remains

Mobile advisories went from 32 to 13 false alarms with nine TP and seven unresolved observations in each run. Contrast went from seven false alarms to one. The other four false alarms involved indirect focus, a fragment filter and two API feedback probes. The remaining contrast case concerns a logo. Three of the new mobile false alarms were tabs in a desktop illustration deliberately hidden in compact mode. That classification depends on product intent.

| Project | Snapshot | Before TP / FP | After TP / FP | After ENV / UNK |
|---|---|---:|---:|---:|
| Mermaid Live Editor | [`bd525173`](https://github.com/mermaid-js/mermaid-live-editor/tree/bd525173519b3cdaba18360ef1a7b15bd1fe9eef) | 7 / 0 | 7 / 0 | 0 / 0 |
| ngx-admin | [`5183d39b`](https://github.com/akveo/ngx-admin/tree/5183d39b7059e7c2615b00b17a796ba5eaee3efc) | 12 / 2 | 12 / 2 | 1 / 1 |
| SVGOMG | [`dbdb4822`](https://github.com/jakearchibald/svgomg/tree/dbdb48221e2c00718b8108ccd5b8b262c4deea9b) | 1 / 0 | 1 / 0 | 2 / 0 |
| RJSF Playground | [`6b845ae2`](https://github.com/rjsf-team/react-jsonschema-form/tree/6b845ae2bef7ff234842da63ed623aa55a17688e) | 4 / 0 | 4 / 0 | 2 / 0 |
| JS Paint | [`53be67ab`](https://github.com/1j01/jspaint/tree/53be67ab8c47cc0d2168899e7481bc04839c4c81) | 8 / 0 | 7 / 0 | 4 / 0 |
| WebGL Fluid Simulation | [`ab2a1eca`](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation/tree/ab2a1eca87ffe0104474b8631f768257e403c2aa) | 8 / 0 | 8 / 0 | 1 / 0 |
| Web Maker | [`2bb8ee85`](https://github.com/chinchang/web-maker/tree/2bb8ee852d733a88ec15d7b43c6ece2c91390612) | 6 / 0 | 6 / 0 | 2 / 5 |
| reveal.js | [`e240e175`](https://github.com/hakimel/reveal.js/tree/e240e175232fa2de660a02bc0d7bf5f655b159bb) | 3 / 0 | 3 / 0 | 6 / 0 |
| Vue Element Admin | [`9b5959ee`](https://github.com/PanJiaChen/vue-element-admin/tree/9b5959ee3502e4b3ab26843ff79befc8632b552f) | 5 / 1 | 5 / 1 | 1 / 1 |
| draw.io | [`c469b6c9`](https://github.com/jgraph/drawio/tree/c469b6c967fa21b18da2ceb4124e20587dcbdc23) | 0 / 3 | 0 / 3 | 1 / 3 |
| Ng-Matero | [`880b7f64`](https://github.com/ng-matero/ng-matero/tree/880b7f64cca44e25f9ffc688e35ec2f207613bac) | 0 / 1 | 0 / 0 | 1 / 0 |
| Vant | [`3aa29fb2`](https://github.com/youzan/vant/tree/3aa29fb2f340f5badc64431a1fa7dbb457c4f773) | 6 / 5 | 6 / 0 | 3 / 0 |
| daisyUI | [`d17af351`](https://github.com/saadeghi/daisyui/tree/d17af3519ffa7827b7f6d9e1fafb6fdb7896d695) | 1 / 5 | 1 / 5 | 8 / 0 |
| Elm TodoMVC | [`538dae22`](https://github.com/evancz/elm-todomvc/tree/538dae2218b295530940d6c37b976be497f65c4f) | 3 / 0 | 3 / 0 | 0 / 0 |
| React Data Grid | [`fd29fd1d`](https://github.com/adazzle/react-data-grid/tree/fd29fd1dd03ec7174b6f8d1062ef0810ad2d2617) | 12 / 0 | 12 / 0 | 0 / 0 |
| Redoc | [`69ffe096`](https://github.com/Redocly/redoc/tree/69ffe09680f1a4ae6be8be4be59c7c484acd4675) | 7 / 4 | 7 / 2 | 1 / 0 |
| PathFinding.js | [`2904a9af`](https://github.com/qiao/PathFinding.js/tree/2904a9afba483c02b5a61eb60fefd63e9b2db78c) | 7 / 0 | 7 / 0 | 0 / 0 |
| Piskel | [`f8c61cfe`](https://github.com/piskelapp/piskel/tree/f8c61cfe0c5487cb5604b18342d5e972f64766dc) | 10 / 0 | 12 / 0 | 0 / 0 |
| Flexbox Froggy | [`55fe4da7`](https://github.com/thomaspark/flexboxfroggy/tree/55fe4da753648364d70c4ef615e0bd92b0687798) | 6 / 1 | 7 / 0 | 3 / 1 |
| Emoji Searcher | [`21d467d6`](https://github.com/muan/emoji/tree/21d467d6b3aca82b24a6cb81cf3912990149e079) | 6 / 11 | 6 / 0 | 2 / 0 |
| NG-ALAIN | [`867d73f1`](https://github.com/ng-alain/ng-alain/tree/867d73f14555ecdc901551a4145fa33199170012) | 10 / 1 | 10 / 0 | 1 / 0 |
| jsdiff | [`695e2eee`](https://github.com/kpdecker/jsdiff/tree/695e2eeec19586dfa621354c17c1ffc6a613ac88) | 4 / 0 | 4 / 0 | 0 / 0 |
| SheetJS | [`6d651175`](https://github.com/SheetJS/sheetjs/tree/6d651175e4b8ec9929733a4ef3563590b8d79f65) | 7 / 0 | 7 / 0 | 1 / 0 |
| Cropper.js | [`2bb99c67`](https://github.com/fengyuanchen/cropperjs/tree/2bb99c67b24798cc53b0409d03bfcff6502d5642) | 0 / 0 | 0 / 0 | 1 / 0 |
| mdBook | [`e5cfc56d`](https://github.com/rust-lang/mdBook/tree/e5cfc56dd8c3a3845469f89f169dc368c7b25942) | 0 / 2 | 0 / 0 | 1 / 1 |
| Chartist | [`4d77caed`](https://github.com/chartist-js/chartist/tree/4d77caed2aefeb89386ade842b88216069ffeed6) | 5 / 6 | 5 / 0 | 4 / 0 |
| react-virtualized | [`c44e2df2`](https://github.com/bvaughn/react-virtualized/tree/c44e2df211b4e25eecb6317e5d0a00108285b3ff) | 7 / 1 | 7 / 1 | 2 / 0 |
| DeveloperFolio | [`cd938aa3`](https://github.com/saadpasta/developerFolio/tree/cd938aa3cb60ce5f27649fcc052c9bda3c97b40e) | 1 / 0 | 1 / 0 | 1 / 0 |
| 2048 | [`478b6ec3`](https://github.com/gabrielecirulli/2048/tree/478b6ec346e3787f589e4af751378d06ded4cbbc) | 3 / 0 | 3 / 0 | 0 / 0 |
| Hextris | [`3f4847dc`](https://github.com/Hextris/hextris/tree/3f4847dc8fd7dab3d1c87e6324b9159d92fbd396) | 6 / 0 | 6 / 0 | 1 / 0 |
