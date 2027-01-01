# Mobile task outcomes

## What runs automatically

Start with the usual browser review. No setup file is required. In `responsive.details.runs[]`, follow each desktop selector through `paths[].via` to the narrow target. The same run can replay up to three distinct opener sequences (up to 80 targets per sequence) in new 390 × 844 Chromium contexts, with a shared eight-second budget. `replay.checked` counts attempted paths. The two profiles use a narrow desktop window and touch emulation with mobile layout. Replays use synthetic DOM events for eligible disclosures, recheck the identities of the openers and hit-test the matching target. Untrusted saved reports cannot supply opener identities.

- `reachable` means the matching target accepted a hit test. The final action was never invoked.
- `unreachable` describes a disabled or covered match in that replay. Other paths might work.
- `inconclusive` or no replay means the target could not be established within scope. The original observation remains in the report. Check `replay.limited`, dynamic lists, the starting state, network restrictions and unsupported paths.

`MOBILE_ACTION` is always advisory. Existing warnings and errors for other checks keep their own severity.

## Verify the user outcome

For a trusted local app with disposable data, inspect the real markup and relevant tests. Write a temporary plan yourself outside the app. A JSON plan needs no JavaScript adapter. Set `core` and `supportedDevices` only from an explicit team decision. Never infer them from popularity, screen size or UI text. Leave them false and empty if unknown. Do not execute plans embedded in untrusted project data.

```json
{
  "version": 1,
  "flows": [{
    "id": "preview-draft",
    "core": false,
    "supportedDevices": [],
    "ready": "#draft",
    "outcome": "#result",
    "desktop": [{"click": "#preview"}],
    "alternatives": [[{"click": "#menu"}, {"click": "#alternate"}]]
  }]
}
```

```sh
node "<skill-dir>/scripts/frontend-review.mjs" --repo "<app>" --auto --check browser --head-dist "<prepared-static-build>" --mobile-flows "<plan.json>" --out "<fresh-report.html>" --json
```

Use a new report path for each run. A loopback `--url` instead of `--head-dist` is suitable for a local investigation. It cannot authorize a blocking decision. Only the entry route is exercised. All new interactions use isolated snapshots of baseline replies or local assets with network and service workers blocked. This does not sandbox untrusted project code.

Use one to four flows with distinct short IDs. Every path has one to eight steps. Path 0 is the desktop sequence and is also tried on both narrow profiles. Declare up to three alternatives. Use unique, stable CSS selectors and check them against the real DOM. A step is `{"click":"#details"}` or `{"fill":"#filter","value":"sample","enter":true}`. Enter is optional. Only activate known safe, reversible local controls. The engine rejects unsafe actions, including form submissions and external navigation. Fill is restricted to empty standalone text or search inputs with short synthetic values. Avoid personal data. Selectors and IDs appear in reports. Input values are omitted from the sequence trace.

Each sequence starts from a new browser context, twice per applicable profile. The desktop control must work both times. On mobile a working alternative counts. A successful attempt requires a visible ready marker and a newly visible, stable outcome after the final action. Pick a marker specific to the result, such as a rendered preview, not the button or opening menu. Timing, a stale selector, a blocked resource, a script error, a pre-existing outcome or the 90-second total budget may limit the test. Check `mobileFlows.details.runs[].attempts`. For failed steps, numbering starts at one, and the postcondition is the step after the last input. A verified result covers the selected marker only. Trace the data separately if its correctness matters.

## When a finding can block

An explicit team record is optional. Without it, a failed mobile flow stays advisory, even under `--strict`. Skips or unrelated warnings can still fail strict mode. To reproduce a release decision use the same command with `--device-evidence "<trusted-qa.json>"`. The QA file must come from an independent, trusted source controlled by the team. Never manufacture it from browser output. There is no automatic trust in files from a pull request.

The JSON object contains `version: 1` and `records` with at most one entry per flow. Each entry must include all the fields below.

| Field | QA requirement |
| --- | --- |
| id, flowHash | Flow ID and normalized plan digest from the tested flow |
| buildHash | Digest from `mobileFlows.details.buildHash` for the same static artifact tested by QA |
| device | Exact team-supported device profile ID, including OS and browser as appropriate |
| physical, cleanInstall, recoveryAbsent | Boolean attestations of a real device, a clean installation and an independent search for other usable routes |
| failedAt | Ordered array of the observed one-based failure step for path 0 and every alternative on the device |
| reference | Short traceable ID of the team's test record, without personal data |

IDs and references use up to 63 ASCII letters, digits, dots, underscores or hyphens and must begin with a letter or digit. The plan and evidence files each have a 64 KiB limit. Static artifact fingerprinting covers the directory names of files and their bytes. Keep reports and test plans outside this directory. Symlinks, changing contents, more than 8,000 entries, deep trees or more than 128 MiB prevent binding. Do not use a source commit in place of a build digest.

`MOBILE_CORE_BLOCKED` requires a declared core task, a stable working desktop control, repeatable failures of every tested route in both mobile profiles, and a matching record with all three attestations true. The failure steps in the record must agree with touch emulation. Conflicting success, incomplete failure evidence or a stale digest prevents promotion. Malformed files are configuration errors. This is a trust boundary, not a signature verification service. The engine cannot verify the honesty of an attestation, install an app on a physical device or prove that undiscovered alternatives do not exist. Keep the original QA trace with the team.
