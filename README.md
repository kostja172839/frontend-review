# Frontend Review 0.8.0 · recorded evidence

[Download the reports](frontend-review-0.8.0-evidence.zip) · [Release](https://github.com/kostja172839/frontend-review/releases/tag/v0.8.0) · [Method and results](https://github.com/kostja172839/frontend-review/tree/v0.8.0/benchmark/0.8.0)

The archive contains the raw JSON from both 30-project comparisons, the review decisions, a local report and a verifier. It also contains separate sample exercises. Those exercises do not count toward the benchmark. The archive excludes third-party application builds.

SHA-256 of `frontend-review-0.8.0-evidence.zip`

```
b1c7a78d2d87513e5a6ee1e14e8e8b1f1c14725f56af06a911ee3f84d4453940
```

After extracting the ZIP, run these commands from the directory containing `VERIFY.md`. Node.js 20+ is sufficient.

```sh
node count.mjs first
node count.mjs sequential
```

The first comparison checks 180 reports, the second checks 60. They share 30 previous browser reports. The sequential run reproduced all 14 false positives from 0.7.0. To check the reports against the exact release code, follow the [instructions in the tagged tree](https://github.com/kostja172839/frontend-review/tree/v0.8.0/benchmark/0.8.0#reproduce-the-counts).

This recount checks saved data. It does not rebuild the applications, rerun the browsers or verify manual labels independently. The [MIT license](LICENSE) is included in the archive.
