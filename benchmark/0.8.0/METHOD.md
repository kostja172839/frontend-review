# Paired evaluation on 30 saved revisions

Each project contributes three reports per version. The browser checks run against the same static entry point. The source and rollout checks use the same source revision and first parent. A saved deployment can differ from its corresponding source tree. Consult the `linked` field before attributing anything to a source revision.

From the project root, run `node benchmark/0.8.0/verify.mjs` with Node 20 or newer. To verify the original reports as well, pass the extracted evidence directory as the first argument. Each comparison directory must contain the baseline JSON files in `before/` and the candidate reports in `after/`. The full comparison uses 90 files per version. The separate sequential browser comparison uses only the 30 browser reports per version. The verifier checks each SHA-256 digest, version, revision, execution mode, check status, responsive route, recorded path and signal against the comparison.

Each comparison uses the same 0.7.0 reference run. Do not combine 0.8.0 passes or pick a preferred observation per project. `coverage.csv` records the startup state and scope limits. `replay-paths.csv` distinguishes attempted paths from untested ones. `all-signals.csv` and `projects.csv` provide the detailed and project-level figures.

## What counts

One signal is a single item in a check's findings array after the scanner combines widths. Every severity counts, including mobile advisories. A TP is an observation supported by the saved evidence. FP indicates a disproved observation, expected behavior or a working alternative. ENV marks a testing limitation. UNK means the evidence is insufficient. Precision uses TP divided by TP plus FP. Groups count adjudicated causes within a project. Several signals may share a cause.

A matching observation requires a unique combination of project, mode, check, code, route, selector, widths, source location, keyboard step and geometry class. The regenerated signal ID and position in the report do not affect matching. The 0.7.0 label carries forward only when the message, measurement, severity, confidence and advisory flag also agree. New, changed and ambiguous observations stay UNK until reviewed. A separately reviewed verdict is tied to a SHA-256 digest of the candidate observation. Each signal retains its own reason. An absent observation alone does not demonstrate a fix.

Path counts and replay outcomes are reported separately. An observed control or reachable route alone does not establish that the user's task succeeded. A narrow desktop viewport and simulated touch input do not establish device support or a clean installation. Checks marked skipped and routes marked limited are coverage gaps.

This is a repeated comparison on known development data. It cannot establish recall, precision on unseen sites or independent adoption.
