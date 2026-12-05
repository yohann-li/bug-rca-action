# Bug RCA (Evidence-Gated)

**An AI can name a root cause before it has reproduced the bug.** Ask for the failing check, the trace, and the result after the proposed correction. Bug RCA runs Claude Code or Codex against a pinned commit and records the evidence behind its report.

| Before | With Bug RCA |
| --- | --- |
| A plausible explanation from an issue description | A report grounded in one Git commit, with gaps called out |
| “I reproduced it” in a chat transcript | Reproduction steps and, when captured, Playwright traces and verification receipts |
| A shared environment or a manually prepared checkout | A disposable Docker sandbox and a replay of the investigation’s ACP sessions |

## Quickstart

1. Copy [the example workflow](examples/bug-rca.yml) to `.github/workflows/bug-rca.yml` in your repository. It uses Node.js 24, Docker on Ubuntu, and a full checkout of the workflow branch.
2. Set a model variable and its corresponding Actions secret. Use `BUG_RCA_CLAUDE_MODEL` with `ANTHROPIC_API_KEY`, or `BUG_RCA_CODEX_MODEL` with `OPENAI_API_KEY`. Set the repository variable `BUG_RCA_AGENT=codex` to use Codex for issue comments. Manual runs let you pick either agent.
3. Comment `/rca` on an issue as an owner, member, or collaborator. To include a preview, comment `/rca https://preview.example.com`. Open the workflow run for the summary, or the issue for the posted report.

To use another provider endpoint, set `base-url` in the Action inputs. Claude defaults to `https://api.anthropic.com` and Codex defaults to `https://api.openai.com/v1`. Use an explicit HTTP(S) endpoint without credentials, a query, or a fragment.

## Security and privacy

- Comment triggers require an allowed GitHub author association and a matching command. The example workflow checks out the workflow branch and disables checkout credential persistence. Private repositories use that full checkout as the seed source.
- The GitHub token handles Issue API calls on the runner. The sandbox receives the selected model credentials, a Git bundle for the pinned commit, and any explicitly configured investigation context. The configured model provider sees the requests made during analysis. The container has network access for providers and reproduction.
- Issue comments and step summaries redact the provided tokens and Bearer credentials. The report can still include source excerpts, issue details, and preview context. Disable `post-comment` to keep the report off the issue and check your workflow log visibility before including private context in a public run.
- `upload-artifacts: auto` enables uploads for private repositories and skips them for public repositories. Archives can contain private code, prompts, logs, traces, and browser evidence. GitHub governs access to uploaded artifacts. Use `upload-artifacts: 'false'` to disable uploads.

## Under the hood

The Action turns the issue into a bug snapshot, derives the branch and full commit SHA from the workflow, and invokes `@bug-rca/core` in local Docker mode. The core starts the selected ACP adapter, collects tool observations, and applies its evidence gate before declaring a verified result. The optional Playwright trace records browser observations. The acpx replay directory records session identities and turn ordering.

The composite Action returns `run-id`, `status`, `stop-reason`, `report-path`, `archive-dir`, `replay-dir`, `should-upload-artifacts`, and `skipped`. A completed Action can return a failed or cancelled investigation status. Workflow setup and API errors fail the Action step.

| Input | Default or behavior |
| --- | --- |
| `agent`, `api-key`, `model` | `claude` by default. Supply a key and model for the chosen agent. |
| `base-url`, `codex-effort` | Provider’s official URL. Optional Codex effort is `low`, `medium`, `high`, or `xhigh`. |
| `github-token`, `post-comment` | Workflow token and `true`. Posting needs `issues: write`. |
| `issue-number`, `trigger-command` | Event issue number and `/rca`. Supply an issue number for manual runs. |
| `allowed-associations`, `preview-url` | `OWNER,MEMBER,COLLABORATOR`. An explicit preview input takes precedence over the comment URL. |
| `sandbox-image`, `project-profiles-dir` | `ghcr.io/yohann-li/bug-rca-sandbox:acpx`. Profiles are optional and relative to the checkout. |
| `timeout-ms`, `max-tool-calls` | `900000` and `400` per investigation. |
| `upload-artifacts` | `auto`. Also accepts `true` or `false`. |
| `core-package-path` | Optional built core package directory or entry file, relative to the checkout. |

For Action development, run `node --test github-action/src/action.test.mjs` from the source repository, or `node --test src/action.test.mjs` from the standalone repository. The suite uses a fake analyzer and a loopback GitHub API.

[Publishing the Marketplace Action](PUBLISH.md)
