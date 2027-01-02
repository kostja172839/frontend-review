# Run Frontend Review in a coding agent

Use Node.js 20 or newer. To install from the prebuilt package, run these from your project. The first command previews missing files. Run the second after checking the destination.

```sh
npx --allow-remote=root https://kostja172839.github.io/frontend-review/0.8.1.tgz install --agent codex
npx --allow-remote=root https://kostja172839.github.io/frontend-review/0.8.1.tgz install --agent codex --write
```

If you already cloned Frontend Review, point its installer at an existing project instead. Quote paths containing spaces.

```sh
node install.mjs --repo "../app" --agent codex
node install.mjs --repo "../app" --agent codex --write
```

Choose one location your client reads. Each installs the same `frontend-review/` folder containing `SKILL.md`, scripts and references. Start a session in the project and invoke the skill there.

| Client and official guide | `--agent` | Repository directory | How to start |
| --- | --- | --- | --- |
| [Codex](https://developers.openai.com/codex/skills/) | `codex` | `.agents/skills/` | Type `$frontend-review`. |
| [Claude Code](https://code.claude.com/docs/en/skills) | `claude` | `.claude/skills/` | Type `/frontend-review`. If missing, try `/reload-skills`. |
| [Cursor Agent](https://cursor.com/docs/context/skills) | `cursor` | `.cursor/skills/` | Type `/` in Agent chat and select `frontend-review`. |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills) | `copilot` | `.github/skills/` | Ask `Use /frontend-review to review this project.` In an existing session, use `/skills reload` first. |
| [Other clients that scan .agents](https://agentskills.io/client-implementation/adding-skills-support) | `generic` | `.agents/skills/` | Select `frontend-review` in the client's skill picker or request it by name. |

Codex, Cursor Agent and Copilot CLI can share one `.agents/skills/` installation. Check your client's skill list before creating a second copy. Discovery depends on client version, workspace trust and settings. The installer only copies files into the selected project. It leaves workflows, dependencies and user settings alone.

Rerunning skips identical files. A conflicting file stops the preview or installation before writing. The installer rejects symlinks and junctions in the skill tree or destination path. To update a modified copy, review local changes and move it outside the skill directory before reinstalling.

## CLI fallback

If the agent cannot discover skills or run shell commands, run the static review directly from the project root. Substitute your installation directory from the table.

```sh
node .agents/skills/frontend-review/scripts/frontend-review.mjs --repo . --extended --json
```

From the Frontend Review checkout you can also run `node frontend-review.mjs --repo "../app" --extended --json` without installing the skill. For untrusted code, use the static command from a trusted checkout. Inspect skipped checks in the output.

Use `--auto` only with trusted projects. It can execute project scripts, builds and tests with your local privileges. Browser checks need Playwright and a supported browser. The agent can investigate individual findings beyond the CLI run.
