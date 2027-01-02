# Try Frontend Review on one local screen

Pick one task from a change you're reviewing. For example, can someone still clear a filter when the toolbar collapses? Write down the result you expect before you run the check.

Use an isolated, trusted preview with disposable data and no live services or credentials. The browser interacts with the page. Even a GET can change server state. You don't need an agent, an API key, a CI change or access to the app's source.

## Run the browser check

Start in a new empty folder **outside your app** with Node.js 20+ and npm. Install Frontend Review and Playwright in this folder only. If you already have a compatible browser, set `FR_CHROMIUM` to its executable and skip the Chromium download. Replace the URL with a loopback address for your screen, without a query string or fragment. The empty `ui-trial` directory keeps the source scanner away from your project.

```sh
npm install --prefix . --no-save --package-lock=false --ignore-scripts playwright@1.62.1 frontend-review@0.8.1
npx playwright install chromium
mkdir ui-trial
npx frontend-review --repo ui-trial --all --auto --check browser --url http://127.0.0.1:4173/ --lang en --out review.html --evidence screens
```

Open `review.html` locally. Compare the 1366 px and 390 px screenshots under **Screenshots**. If either shows a login, a loading screen or missing content, fix the preview first. Use fresh output names on a rerun. Exit 1 means a check failed, 2 means the run failed, and 0 can still include warnings and skips.

## Check one result yourself

Look under **Mobile actions** for a path. The selectors show the desktop control, any intermediate steps and the mobile target. Search for a selector in the browser's Elements panel. At 390 px, follow the path, activate the control and check the outcome you wrote down. A `reachable` hit test stops before activation. An `inconclusive` result leaves the question open. If there's no matching path, try your task anyway and note what the report missed.

In a local run on [mdBook's documentation](https://github.com/rust-lang/mdBook/tree/e5cfc56dd8c3a3845469f89f169dc368c7b25942), the **Contributors** link was inconclusive in both narrow profiles. A separate Playwright check opened the contents menu, followed the link and verified the Contributors heading with both mouse and emulated touch. We could dismiss that concern for this build.

## Optional feedback

[Share one result](https://github.com/kostja172839/frontend-review/issues/new?template=field-report.md) if it's safe to make public. Keep screenshots, raw reports and private URLs local. A missed issue or unhelpful result is useful feedback too.

> I ran [version] on [screen or public revision] to check [task]. The report showed [signal, path or skip]. When I tried it, [outcome]. We decided to [fix, add a test, dismiss or leave open] because [reason].
