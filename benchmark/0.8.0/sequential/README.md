# Sequential browser repeat on all 30 saved revisions

The second 0.8.0 pass used one worker and compared all 30 browser reports with the same 30 browser reports from 0.7.0. All 14 original false positives were still present. The same 85 confirmed cause groups were represented.

| Version | Signals | TP | FP | ENV | UNK | TP groups | Precision |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0.7.0 | 233 | 157 | 14 | 50 | 12 | 85 | 91.81% |
| 0.8.0 sequential | 230 | 154 | 14 | 50 | 12 | 85 | 91.67% |

The difference in signal count comes from Piskel. The two unlabelled controls at 390 and 1366 px now share selectors across widths. The scanner combined four observations into two. Four clipped layer and palette controls occupied the right column where five layer examples appeared in the prior report. The shared cause remained. JS Paint produced six unlabelled message icons at 390 px only, with the same underlying template.

The checker recorded 118 paths on ten projects and attempted 106 on eight. Of those, 90 targets were reachable with both narrow mouse input and simulated touch. Nine more Redoc scroll paths were reachable with simulated touch and inconclusive with a narrow mouse viewport. Seven remained inconclusive on both profiles. The other 12 recorded paths were untested. The tool recorded no unreachable targets in this pass.

| Project | Recorded | Attempted | Reachable on both | Touch reachable, mouse inconclusive |
|---|---:|---:|---:|---:|
| Mermaid Live Editor | 1 | 1 | 1 | 0 |
| ngx-admin | 2 | 2 | 2 | 0 |
| reveal.js | 1 | 0 | 0 | 0 |
| draw.io | 70 | 70 | 65 | 0 |
| Vant | 12 | 12 | 12 | 0 |
| daisyUI | 3 | 3 | 3 | 0 |
| Redoc | 15 | 15 | 6 | 9 |
| Emoji Searcher | 6 | 0 | 0 | 0 |
| mdBook | 2 | 2 | 1 | 0 |
| Chartist | 6 | 1 | 0 | 0 |

All 28 MOBILE_ACTION signals stayed advisory. Eight observations support a problem, thirteen were false positives and seven remain unresolved. The scanner rechecked access to controls. A target that passes a hit test may still fail to complete the task. This benchmark supplied no team-defined flow or physical-device evidence.
