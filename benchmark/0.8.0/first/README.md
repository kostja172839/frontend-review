# First pass on 30 saved revisions

The original 0.8.0 run produced 243 signals. Of those, 156 have supporting evidence, 11 are false positives, 63 reflect test conditions and 13 remain unresolved. Precision among the 167 classified as true or false is 93.41%. The 0.7.0 baseline was 91.81% on 171 such observations.

**The apparent improvement is sensitive to page readiness.** The draw.io desktop capture still shows the splash screen. Three previous false positives and two unresolved actions disappeared with the missing editor. The first run alone cannot establish that the checker has become more precise.

| Observation | Evidence and interpretation |
|---|---|
| DeveloperFolio | The narrow capture shows a splash screen with no controls. The desktop page shows 34 controls. The mismatch accounts for five mobile advisories. Desktop content exposed six social links without text, a title or an accessible label in the component markup, plus two low-contrast subtitles. The shared subtitle rule sets #868e96 on white, yielding 3.32 for regular 19–20 px text. External icon fonts and emoji images were blocked by the harness. The two additional cause groups reflect different page coverage. |
| React Data Grid | The desktop screenshot shows “Something went wrong” and “Show Error”. The narrow run loaded a table. Six previous desktop checkbox observations disappeared while narrow evidence for the same issue remained. The underlying resource error is unresolved. |
| Piskel | Two unlabelled controls have common selectors across both widths, combining four baseline observations into two. Saved geometry places the two palette buttons at x = 530 and 693 with a 390 px viewport. They share the clipped right column with the two layer buttons. The four mobile observations support clipping alone. |
| daisyUI | The five examples come from shuffled testimonial links. The baseline had five other false positives. A stable overall count can conceal changes in which controls are tested. |
| JS Paint | Dialog position and exception counts vary. The unlabelled error icon reuses the previously confirmed message box template. |
| Hextris | The report lacks the URL or reason for a script failure. Its status stays unknown. |

All 29 MOBILE_ACTION reports were advisory. The checker recorded 56 paths, attempted 44 of them and observed 34 targets reachable in both the narrow and touch-emulation profiles. Ten attempts were inconclusive on both profiles. Twelve paths were untested. This replay uses hit testing and does not establish a successful final user action.

The source and rollout modes emitted no signals. Six of 180 source checks ran. All 30 separate rollout checks skipped. No team flow or physical-device evidence was supplied.
