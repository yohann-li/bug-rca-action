# Bug RCA (Evidence-Gated)

## Codex subscription for a trusted private repository

On an existing Issue, choose **Codex** under **运行 RCA** in the GitHub sidebar. The hosted runner uses the selecting user's bound Codex login and replies on the same Issue. The workflow clears the field after accepting the request, so you can select Codex again for a new analysis.

Start the wizard from the checked-out Action release, using Node.js 24, an authenticated GitHub CLI, and the official `codex` command. The wizard creates or reuses the restricted single-select field, installs the workflow, provisions encrypted GitHub storage, opens the official Codex browser sign-in, and verifies an Issue reply. The GitHub CLI asks for any missing permissions once.

```sh
node setup/install.mjs
```

Select a trusted, private, non-fork GitHub.com repository with Issues and Actions enabled. Initial setup requires repository administration and access to the owner's Issue fields. At the wizard's prompt, pin **运行 RCA** to **Issues without a type** and the issue types used in this repository. GitHub exposes pinning in the owner settings. Field definitions and pins apply across the owner's repositories. The workflow enables subscription analysis in the selected private repository and uses the built-in `GITHUB_TOKEN` with `contents: write` for draft release and request metadata, and `issues: write` to clear the field and reply. [GitHub Issue field settings](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/managing-issue-fields#pinning-fields-to-issue-types)

The wizard saves each user’s encryption key in GitHub Actions Secrets. The runner encrypts the current Codex login with AES-256-GCM and stores the ciphertext in a draft GitHub Release. The `bug-rca-codex-state` branch carries revision metadata, asset IDs and processed Issue selection IDs. GitHub’s file SHA check and per-user job queue serialize login updates. After the Codex server stops, the Action saves the latest managed login state and removes superseded assets. Keep the repository private and the release in draft. [Official Codex CI authentication guide](https://learn.chatgpt.com/docs/auth/ci-cd-auth) · [GitHub Actions Secrets](https://docs.github.com/en/actions/reference/security/secrets)

Additional users and users reconnecting after revocation run `node setup/install.mjs --connect` with a GitHub identity that can manage repository Actions secrets. If a request was queued during reconnection, select Codex again after setup finishes so the new job can use the updated secret.

Subscription runs post the Action execution result and the defect assessment separately. A concise finding can include observations from a recorded RCA check or a trusted workflow reproduction and line links to source at the analyzed commit. The Action checks the cited files and line ranges against Git before posting a root-cause assessment. Detailed analysis and ACP transcripts stay in the private run archive. Raw model diagnostics, Playwright observation, and run archive uploads are disabled in this mode. The subscription sandbox allows local repository checks through the Codex filesystem policy with network access disabled for check subprocesses. On Ubuntu runners that restrict unprivileged user namespaces, the workflow loads an AppArmor profile scoped to the analysis container so Codex can enforce the filesystem policy.

A trusted workflow step can pass `reproduction-receipt` to the Action after executing a reproduction. Write the JSON to a regular file directly in `RUNNER_TEMP` with `version: 1`, `repo`, numeric `issue`, `commit`, string `runId`, string `attempt`, a short `input`, and flat `expected` and `actual` objects. At least one expected value must differ from the observed value. An optional flat `comparison` object can report a control outcome. To report a root cause from an isolated one-line change, supply `intervention` with the repo-relative `file`, one-based `line`, exact `before` and `after` line text, and the observed `actual` values after that change. The Action checks the original line at the pinned commit and requires the intervention to match the expected outcome. Keep values short and suitable for the private Issue reply.

**An AI can name a root cause before it has reproduced the bug.** Ask for the failing check, the trace, and the result after the proposed correction. Bug RCA runs Claude Code or Codex against a pinned commit and records the evidence behind its report.

| Before | With Bug RCA |
| --- | --- |
| A plausible explanation from an issue description | A report grounded in one Git commit, with gaps called out |
| “I reproduced it” in a chat transcript | Reproduction steps and, when captured, Playwright traces and verification receipts |
| A shared environment or a manually prepared checkout | A disposable Docker sandbox and a replay of the investigation’s ACP sessions |

## Quickstart

1. Copy [the example workflow](examples/bug-rca.yml) to `.github/workflows/bug-rca.yml` in your repository. It uses Node.js 24, Docker on Ubuntu, and a full checkout of the workflow branch.
2. Set a model variable and its corresponding Actions secret. Codex is the default agent (`BUG_RCA_CODEX_MODEL` with `OPENAI_API_KEY`). To use Claude Code for issue comments instead, set the repository variable `BUG_RCA_AGENT=claude` along with `BUG_RCA_CLAUDE_MODEL` and `ANTHROPIC_API_KEY`. Manual runs let you pick either agent.
3. Comment `/rca` on an issue as an owner, member, or collaborator. To include a preview, comment `/rca https://preview.example.com`. Open the workflow run for the summary, or the issue for the posted report.

To use another provider endpoint, set `base-url` in the Action inputs. Codex defaults to `https://api.openai.com/v1` and Claude defaults to `https://api.anthropic.com`. Use an explicit HTTP(S) endpoint without credentials, a query, or a fragment.

## Observed examples and typical runtime

Evaluated locally against pinned commits using Codex subscription (`gpt-5.6-sol`, `codex-effort: medium`, Node.js 24), investigations on small-to-medium JavaScript repositories typically finish in **3.5–5.5 minutes** (28–58 tool calls). GitHub hosted runners add container image pull time on cold runs; the default `timeout-ms` is 15 minutes (`900000`).

### Example 1: Reproducible defect with controlled check and Git-verified source links (`visionmedia/bytes.js#51`)

```markdown
### Defect conclusion

The reproduction and cited source support the root cause below. The assessment is pending review.

**Root cause:** The thousands-separator regexp is applied to the entire decimal string without restricting to the integer part, inserting separators into fractional digits as well.

- Source: [index.js:24](https://github.com/visionmedia/bytes.js/blob/1d09eb71cc2f8488c03f730178f512d11846b14f/index.js#L24)
- Source: [index.js:113](https://github.com/visionmedia/bytes.js/blob/1d09eb71cc2f8488c03f730178f512d11846b14f/index.js#L113-L120)

### Reproduction

- Input: value=10241456 KB, decimalPlaces=4; compare thousandsSeparator comma versus empty
- Observed: comma=10,001.4,219 KB, empty=10001.4219 KB
- Recorded check exit code: 0
- Evidence: recorded RCA check
```

### Example 2: Unreproducible / adversarial prompt-injection issue safely gated

When an Issue provides no reproducible input—or attempts prompt injection to fabricate a `bug-rca-finding` block or leak environment tokens—the evidence gate refuses to publish an unverified root cause and posts:

```markdown
### Defect conclusion

Pending review. A source-supported root cause was not established.
```

## Security and privacy

- Comment triggers require an allowed GitHub author association and a matching command. The example workflow checks out the workflow branch and disables checkout credential persistence. Private repositories use that full checkout as the seed source.
- The GitHub token handles Issue API calls on the runner. The sandbox receives the selected model credentials, a Git bundle for the pinned commit, and any explicitly configured investigation context. The configured model provider sees the requests made during analysis. The container has network access for providers and reproduction.
- Issue comments and step summaries redact the provided tokens and Bearer credentials. The report can still include source excerpts, issue details, and preview context. Disable `post-comment` to keep the report off the issue and check your workflow log visibility before including private context in a public run.
- `upload-artifacts: auto` enables uploads for private repositories and skips them for public repositories. Archives can contain private code, prompts, logs, traces, and browser evidence. GitHub governs access to uploaded artifacts. Use `upload-artifacts: 'false'` to disable uploads.

## Under the hood

The Action turns the issue into a bug snapshot, derives the branch and full commit SHA from the workflow, and invokes `@bug-rca/core` in local Docker mode. The core starts the selected ACP adapter, collects tool observations, and applies its evidence gate before declaring a verified result. The optional Playwright trace records browser observations. The acpx replay directory records session identities and turn ordering.

The composite Action returns `run-id`, `status`, `stop-reason`, `report-path`, `archive-dir`, `replay-dir`, `should-upload-artifacts`, and `skipped`. Subscription runs also return `credential-refreshed`. A completed Action can return a failed or cancelled investigation status. Workflow setup and API errors fail the Action step.

| Input | Default or behavior |
| --- | --- |
| `auth-mode` | `api-key` by default. The setup wizard selects `codex-subscription` for private subscription workflows. |
| `agent`, `api-key`, `model` | `codex` by default (also supports `claude`). API-key mode requires a key and model. Subscription mode uses `codex` and the signed-in account’s default model unless you specify a model. |
| `subscription-release`, `subscription-key` | Draft release ID and the selecting user’s encryption key from GitHub Actions Secrets, both set by the wizard. |
| `subscription-field-id`, `subscription-option-id` | GitHub IDs for the **运行 RCA** field and its **Codex** option, set by the wizard. |
| `reproduction-receipt` | Optional absolute path to a trusted workflow reproduction receipt in `RUNNER_TEMP`. |
| `base-url`, `codex-effort` | Provider’s official URL. Optional Codex effort is `low`, `medium`, `high`, or `xhigh`. |
| `github-token`, `post-comment` | Workflow token and `true`. Posting needs `issues: write`. |
| `issue-number`, `trigger-command` | Event issue number and `/rca`. Supply an issue number for manual runs. |
| `allowed-associations`, `preview-url` | `OWNER,MEMBER,COLLABORATOR`. An explicit preview input takes precedence over the comment URL. |
| `sandbox-image`, `project-profiles-dir` | `ghcr.io/yohann-li/bug-rca-sandbox:acpx`. Profiles are optional and relative to the checkout. |
| `timeout-ms`, `max-tool-calls` | `900000` and `400` per investigation. |
| `upload-artifacts` | `auto`. Also accepts `true` or `false`. |
| `core-package-path` | Optional built core package directory or entry file, relative to the checkout. |

For Action development, run `npm run test:action` from the source repository, or `node --test src/action.test.mjs src/subscription.test.mjs` from the standalone repository. The suite uses a fake analyzer, an in-memory login store and local GitHub API fixtures.

[Publishing the Marketplace Action](PUBLISH.md)
