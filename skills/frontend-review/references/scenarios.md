# Generate the missing scenario

Read the automatic browser evidence first. In `details.runs` inspect `tested`, `incomplete`, `cases`, `fields`, `actions`, focus traces and screenshot names where applicable. Add separate checks only for the gaps. A pass for a control does not validate unobserved follow-up actions. Record additional reproductions separately, including whether the test required project-specific knowledge.

Choose the highest-impact interaction from the diff or product entry point. Identify its route, initial data, event and observable effect. Trace the component into the service or state model. Reuse real fixtures, a local test server, or interceptors for deterministic responses. Use the actual component or handler under test. Save generated files only in a disposable directory. Make at most two targeted repairs to each generated test before reporting what blocked it.

## Browser

Use Playwright with the accessible names and selectors observed in the actual page. In a fresh context disable service workers, downloads and external network. Intercept endpoints before navigation. Never click irreversible controls against a live backend. Record how to return to a known starting point.

1. Exercise a real action such as navigating tabs, expanding a panel, filtering, or editing a draft locally. Verify the resulting state, not just the presence of a button. Repeat keyboard-only. Reopen or navigate back where appropriate.
2. Use deferred route responses for an actual read operation. Issue A then B, complete B then A and assert B is still shown. Verify loading, failures and retry from a controlled 503. If no safe transport can be intercepted use an existing local unit harness.
3. For validation or save, stub mutations and count calls. Try missing required values, double click, rejection and retry. Verify one logical action, persistent input and correct error feedback. If this would require live or privileged data, skip that step and document it.
4. Check a narrow viewport and a large one. Inspect focus after opening and closing menus, horizontal clipping, controls under overlays and whether long text still fits. Give concrete steps for the affected user.

## Temporary adapters for trusted code

The CLI imports a default object or factory `async ({root,base,head}) => object` from a local .mjs file. Load project exports from a reviewed temporary copy, or transform an actual component with its own native toolchain. Never execute arbitrary PR-provided adapters.

- Race adapter returns `{create(request)}`. Each call must create isolated state and return `{search(key), read()}`. Start exactly one controlled `request(key)` synchronously in search and return a promise settling after all state updates. Handle errors as the real UI does. Map read to `{value,loading,error}` with boolean flags. Test late success, late error, pending, current failure and A → B → A. If the abstraction does not fit, generate a native test instead.
- Rollout adapter returns `{hosts, remotes, probe, windows}`. Use actual before/after modules. Each version list contains distinct short strings. `probe(host,remote)` must verify an observable user action and return true, false or undefined. `windows` is an optional array of `{name,hosts,remotes}` listing reachable mixed versions during release and rollback. Include stale tabs and cached remotes. Local modules released together do not imply an independent deployment risk.

In a temporary copy, a controlled negative case can demonstrate that a test actually detects failure. Keep that evidence separate from findings on unmodified code.
