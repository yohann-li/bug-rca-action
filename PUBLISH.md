# Publish Bug RCA to GitHub Marketplace

The standalone repository root contains `action.yml`, the Action source, documentation, vendored core, and the sandbox build context. Prepare the release from a clean source checkout using Bash and Node.js 24.

## 1. Stage the release

Run these commands from the source repository root. The npm commands use your release environment’s package registry to resolve and install dependencies.

```bash
npm ci
npm run verify

release="$(mktemp -d)"
pack="$(mktemp -d)"
cp -R github-action/. "$release/"
mkdir -p "$release/.github/workflows" "$release/vendor" "$release/sandbox-image/acpx" "$release/sandbox-image/repos"
mv "$release/workflows/publish-image.yml" "$release/.github/workflows/publish-image.yml"
rmdir "$release/workflows"

image_src=sandbox/bug-rca/image
cp "$image_src"/{Dockerfile,entrypoint.sh,prepare-repo.sh,rca-collect.sh,playwright-mcp.json} "$release/sandbox-image/"
cp "$image_src"/acpx/{package.json,package-lock.json} "$release/sandbox-image/acpx/"
touch "$release/sandbox-image/repos/.gitkeep"

npm pack --workspace @bug-rca/core --pack-destination "$pack"
cp "$pack"/bug-rca-core-*.tgz "$release/vendor/core.tgz"
(
  cd "$release/vendor"
  npm init -y
  npm install --omit=dev --no-audit --no-fund ./core.tgz
  node -e "if (typeof require('@bug-rca/core').createAnalyzer !== 'function') process.exit(1)"
  rm core.tgz package.json package-lock.json node_modules/.package-lock.json
)

node --test "$release/src/action.test.mjs" "$release/src/subscription.test.mjs"
printf 'Release files staged at %s\n' "$release"
```

Review the staged files and third-party license notices before publishing. Include only the public Action, core package distribution, its runtime dependencies, and the image build assets above. Use a Linux release environment for the Ubuntu runner distribution. Keep the generated dependencies with each tagged release so callers can load the core without a registry install.

## 2. Create the public repository and publish the image

Create an empty public GitHub repository named `bug-rca-action`. If your organization or repository name differs from the example, update the workflow’s `uses` reference. If you publish outside the default image namespace, update the `sandbox-image` default to `ghcr.io/<owner>/bug-rca-sandbox:acpx`.

```bash
cd "$release"
git init -b main
git add .
git add -f vendor/node_modules
git commit -m "Release Bug RCA Action"
git remote add origin 'https://github.com/<owner>/bug-rca-action.git'
git push -u origin main
```

Replace `<owner>` with your account or organization in the remote URL above. In the new repository’s **Actions** tab, run **Publish Bug RCA sandbox image**. After it succeeds, set the resulting GHCR package visibility to public. In a test repository, run one Claude investigation and one Codex investigation, check the resulting issue comments, and verify that an unauthorized comment skips.

## 3. List the Action on Marketplace

1. Open **Releases**, select **Draft a new release**, and create tag `v1.0.0` on the verified commit.
2. Select **Publish this Action to the GitHub Marketplace**, accept the Marketplace terms, and choose a category. Publish the release.
3. Fetch the release tag and publish the first major tag. Use `<owner>/bug-rca-action@v1` in the example. Consumers can also use the published commit SHA.

```bash
git fetch origin tag v1.0.0
git tag v1 v1.0.0
git push origin refs/tags/v1
```

For each subsequent release, rebuild the staged dependencies and the sandbox image, verify the Action, and publish a new version tag before updating the major tag.

## Verify Codex subscription mode in a private repository

With an authorized private test repository that contains the source checkout on its default branch, start the wizard locally with Node.js 24, an authenticated `gh` command, and the official `codex` CLI.

```sh
node github-action/setup/install.mjs --repo OWNER/PRIVATE-TEST-REPO --source-checkout --verify-issue ISSUE_NUMBER --verify-refresh
```

The hosted runner builds the core and sandbox from this checkout. The wizard sets **Codex** twice in sequence through the Issue field API on the specified open Issue. It creates a private verification Issue if you omit `--verify-issue`. Test setup ages the first login’s refresh timestamp so the official CLI can refresh it during the first job. The wizard checks the bot replies, field resets and successive login revisions. The first job must save a refresh, and the second must complete with the same managed login. For sidebar acceptance, select **Codex** on the configured Issue, wait for the field to clear and the reply to appear, then repeat from the same dropdown. Check that clearing the field produced no extra investigation. The wizard’s JSON summary contains the runner type, counts and booleans. Keep the preceding private Issue and workflow links inside the test team.

For a private test repository with its own source tree, supply `--source-bundle FILE` in place of `--source-checkout`. The gzip archive must contain the Bug RCA workspace build files, core sources, Action and sandbox image context at its root. The wizard uploads the archive to the draft release and pins its SHA-256 in the workflow. The runner investigates the selected repository with that pinned Action build.

The public Marketplace repository is the release destination. Publish the compatible sandbox image and pin the Action release only after private acceptance.
