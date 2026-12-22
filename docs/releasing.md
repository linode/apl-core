# Releasing APL

This guide covers how a new version of APL is released: cutting release branches, building release candidates (RCs), shipping patches, and publishing the final stable release.

- [Overview](#overview)
- [Repositories and workflows](#repositories-and-workflows)
- [Release types](#release-types)
- [How versions are determined](#how-versions-are-determined)
- [The full release flow](#the-full-release-flow)
  - [1. Cut the release branches](#1-cut-the-release-branches)
  - [2. Release the component repositories](#2-release-the-component-repositories)
  - [3. Pin versions in apl-core](#3-pin-versions-in-apl-core)
  - [4. Create an apl-core release candidate](#4-create-an-apl-core-release-candidate)
  - [5. Ship fixes to the release branch](#5-ship-fixes-to-the-release-branch)
  - [6. Publish the stable release](#6-publish-the-stable-release)
  - [7. Complete the release notes](#7-complete-the-release-notes)
- [Patch releases after GA](#patch-releases-after-ga)
- [Running the workflows from the GitHub CLI](#running-the-workflows-from-the-github-cli)
- [Things to keep in mind](#things-to-keep-in-mind)
- [Future improvements](#future-improvements)

## Overview

A release is made up of three stages that is handled by different workflows:

1. **Cut**: Handled by: `Release cut branch`. Creates a `releases/vX.Y` branch in each repository. This freezes the scope of the release.
2. **Release candidate (RC)**: Handled by: `Release Software`. Tags the component repositories, pins their versions in apl-core, and tag apl-core as `vX.Y.Z-rc.N`. Test it. When fixes are needed, cherry-pick them from `main` into the release branch and run the release workflow again.
3. **Stable release**: Handled by: `Release create from branch`. Once an RC is approved, tag apl-core as `vX.Y.Z` with no RC suffix.

```text
main ──●──────●──────●───────────────●──────▶
        \                            (fixes merged to main first)
         \                               │ cherry-pick
releases/vX.Y ──●── rc.1 ────────────────●── rc.2 ── vX.Y.0 ── vX.Y.1 ...
```

> **Fixes always go to `main` first** and are then cherry-picked into the release branch. Never commit directly to a release branch, except for the `versions.yaml` bump in apl-core.

## Repositories and workflows

All workflows live under **Repository → Actions** and run with **Run workflow**. The workflow names currently differ between repositories:

| Repository                                           | Cut branch                                                                                             | Create release                                                                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| [apl-core](https://github.com/linode/apl-core)       | [`Release cut branch`](https://github.com/linode/apl-core/actions/workflows/release-cut-branch.yml)    | [`Release create from branch`](https://github.com/linode/apl-core/actions/workflows/release-create-from-branch.yml)               |
| [apl-api](https://github.com/linode/apl-api)         | [`Release cut branch`](https://github.com/linode/apl-api/actions/workflows/cut-release-branch.yml)     | [`Release create from branch`](https://github.com/linode/apl-api/actions/workflows/release-software.yml)                          |
| [apl-console](https://github.com/linode/apl-console) | [`Release cut branch`](https://github.com/linode/apl-console/actions/workflows/cut-release-branch.yml) | [`Release create from branch`](https://github.com/linode/apl-console/actions/workflows/release-software.yml)                      |
| [apl-tasks](https://github.com/linode/apl-tasks)     | [`Release cut branch`](https://github.com/linode/apl-tasks/actions/workflows/cut-release-branch.yml)   | [`Release create from branch`](https://github.com/linode/apl-tasks/actions/workflows/release-software.yml)                        |
| [apl-charts](https://github.com/linode/apl-charts)   | Manual: create the branch yourself                                                                     | [`Release Software`](https://github.com/linode/apl-charts/actions/workflows/release-software.yml)                                 |
| [apl-tools](https://github.com/linode/apl-core)      | n/a, no release branch                                                                                 | apl-core → [`Release Tools base image from branch`](https://github.com/linode/apl-core/actions/workflows/release-tools-image.yml) |
| [apl-tty](https://github.com/linode/apl-core)        | n/a, no release branch                                                                                 | apl-core → [`Release TTY from branch`](https://github.com/linode/apl-core/actions/workflows/release-tty-image.yml)                |

### Common workflow inputs

| Input                 | Meaning                                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Use workflow from** | The branch the workflow runs against. For cutting, this is usually `main`. For creating a release, pick the `releases/vX.Y` branch.                                                                                                                |
| **Version bump type** | `major` or `minor` when cutting a branch. The Tools/TTY workflows also offer `patch`.                                                                                                                                                              |
| **Pre-release**       | apl-core / Tools / TTY only. `true` creates an RC tag (`vX.Y.Z-rc.N`). `false` strips the RC suffix and creates the stable tag (`vX.Y.Z`).                                                                                                         |
| **Dry run**           | Skips publishing branches, tags, GitHub releases, Docker images and Helm charts. Defaults to `true` in apl-core's workflows, but to `false` in the component workflows. **Explicitly check it for every dry run**, then clear it for the real run. |

> **Tip:** Always do a dry run first and check the logs to confirm the branch or tag name the workflow _would_ create. Then run it again without dry run.

## Release types

APL uses [semantic versioning](https://semver.org/): `vMAJOR.MINOR.PATCH`.

### Major release (`v5.6` → `v6.0`)

Use this when the release contains **breaking changes**: anything that requires users to take action or that removes or replaces functionality. Removing Keycloak is an example.

- Cut the release branch with **Version bump type = `major`**.
- Make sure breaking changes are clearly documented in the release notes, and that any value migrations are in place (see [migrating-values.md](migrating-values.md)).
- Component repositories only get a major bump if they have breaking changes themselves. Every repository is versioned independently.
- Otherwise the flow is identical to a minor release.

### Minor release (`v6.5` → `v6.6`)

The regular release: new features and fixes, backwards compatible.

- Cut the release branch with **Version bump type = `minor`**.
- Follow [the full release flow](#the-full-release-flow).

### Patch release (`v6.6.0` → `v6.6.1`)

Bug fixes on an existing release branch. **No new branch is cut.**

- Merge the fix to `main`, cherry-pick it into the existing `releases/vX.Y` branch, and run the release workflow on that branch.
- For component repositories, `Release Software` on a release branch that is already tagged produces the next patch version automatically (for example `releases/v5.7` with `v5.7.0` → `v5.7.1`).
- See [Patch releases after GA](#patch-releases-after-ga) for the step-by-step.

## How versions are determined

**Git tags are the source of truth for versions.** `package.json` stays at `0.0.0`. The release workflows work out the version from the existing tags and pass it to the build through the Dockerfile `VERSION` build argument.

Each `releases/vX.Y` branch is created once and is never recreated. It holds every RC, the stable release, and all later patch releases for that major/minor series.

- **Cutting a branch:** the workflow finds the highest stable tag, applies the bump type you chose, and creates the branch. It does not create a tag or publish anything.
- **RC (Pre-release checked):** the workflow takes the highest RC tag on the branch and adds one to it. If the branch has no tags yet, it works out the version from the branch name and starts at `rc.1`.
- **Stable (Pre-release unchecked):** the workflow removes the RC suffix from the highest RC tag.
- **`main` and feature branches:** images are tagged with the branch name, and `VERSION` is set to the next minor version.

| Event                             | Result          |
| --------------------------------- | --------------- |
| Cut a minor branch after `v6.0.0` | `releases/v6.1` |
| First RC on `releases/v6.1`       | `v6.1.0-rc.1`   |
| Next RC                           | `v6.1.0-rc.2`   |
| Stable release                    | `v6.1.0`        |
| First patch RC                    | `v6.1.1-rc.1`   |
| Stable patch release              | `v6.1.1`        |
| `main` or feature branch          | `v6.2.0`        |

## The full release flow

The steps below use example versions. Replace them with the versions you are releasing.

| Repository  | Example branch  | Example tag   |
| ----------- | --------------- | ------------- |
| apl-core    | `releases/v6.6` | `v6.6.0-rc.N` |
| apl-api     | `releases/v5.7` | `v5.7.0`      |
| apl-console | `releases/v5.5` | `v5.5.0`      |
| apl-tasks   | `releases/v4.4` | `v4.4.0`      |
| apl-charts  | `releases/v1.6` | `v1.6.0`      |
| apl-tools   | n/a             | `v4.0.0`      |
| apl-tty     | n/a             | `v2.0.0`      |

### 1. Cut the release branches

In **each** of apl-core, apl-api, apl-console and apl-tasks:

1. Go to **Actions → Release cut branch → Run workflow**.
2. Set **Use workflow from** to `main`.
3. Choose the **Version bump type** (`minor` or `major`, see [Release types](#release-types)).
4. Run with **Dry run** checked. Check that the logs show the expected branch name, for example `releases/v6.6`.
5. Run again with **Dry run** unchecked.

For **apl-charts**, create the branch by hand:

```bash
git checkout main && git pull
git checkout -b releases/v1.6
git push -u origin releases/v1.6
```

Checklist:

- [ ] apl-core: `releases/vX.Y`
- [ ] apl-api: `releases/vX.Y`
- [ ] apl-console: `releases/vX.Y`
- [ ] apl-tasks: `releases/vX.Y`
- [ ] apl-charts: `releases/vX.Y` (manual)

### 2. Release the component repositories

For **apl-api, apl-console, apl-tasks and apl-charts**:

1. Go to **Actions → Release Software → Run workflow**.
2. Set **Use workflow from** to the release branch you just cut, for example `releases/v5.7`.
3. Do a dry run and check the tag it would create, then run it for real.

For **apl-tools and apl-tty**, only when they have changes for this release:

1. In **apl-core**, go to **Actions → Release Tools base image from branch** or **Release TTY from branch**.
2. Choose the **Release type** (`patch` / `minor` / `major`), leave **Pre-release** unchecked, and do a dry run first.

Checklist:

- [ ] apl-api: `vX.Y.Z`
- [ ] apl-console: `vX.Y.Z`
- [ ] apl-tasks: `vX.Y.Z`
- [ ] apl-charts: `vX.Y.Z`
- [ ] apl-tools: `vX.Y.Z` (if changed)
- [ ] apl-tty: `vX.Y.Z` (if changed)

### 3. Pin versions in apl-core

On `main`, [`versions.yaml`](../versions.yaml) points at `main` for most components. On the apl-core release branch, pin every component to the tag you just released:

```bash
git checkout releases/v6.6 && git pull
# edit versions.yaml
git commit -am "chore: versions"
git push
```

```yaml
# versions.yaml (example)
api: v5.7.0
console: v5.5.0
consoleLogin: v5.5.0
tasks: v4.4.0
tools: v4.0.0
aplCharts: v1.6.0
tty: v2.0.0
# ...leave the other entries as they are unless they changed
```

The release workflow checks that every entry in `versions.yaml` is semver compatible, so a leftover `main` makes it fail.

### 4. Create an apl-core release candidate

1. In **apl-core**, go to **Actions → Release create from branch → Run workflow**.
2. Set **Use workflow from** to `releases/vX.Y`.
3. Check **Pre-release** to create an RC tag.
4. Do a dry run first, then run for real.

Review what is in the RC by comparing it against the previous release:

```text
https://github.com/linode/apl-core/compare/v6.5.1...v6.6.0-rc.1
```

### 5. Ship fixes to the release branch

When testing finds bugs, fix them on `main` first. Then cherry-pick the fixes into the release branch and run the release workflow again on that branch.

**a. Component repositories** (apl-api, apl-console, apl-tasks, apl-charts):

```bash
git checkout releases/v5.7 && git pull
# Cherry-pick in the order the PRs were merged to main (oldest first)
git cherry-pick <commit-hash>
git cherry-pick <commit-hash>
git push
```

Then run the release workflow again on the release branch:

1. **Actions → Release Software**, with **Use workflow from** set to `releases/v5.7`.
2. Do a dry run and check it would create the next patch, for example `v5.7.1`.
3. Run it for real.

**b. apl-core:**

1. Cherry-pick any apl-core fixes into `releases/vX.Y` the same way (oldest first).
2. Update `versions.yaml` with the new component patch versions, for example `api: v5.7.1`, and commit it as `chore: versions`.
3. Push.
4. Run **Release create from branch** again on `releases/vX.Y` with **Pre-release** checked. It tags the release branch with the next RC number, for example `v6.6.0-rc.2`.

Repeat this step for every fix until the release is approved.

### 6. Publish the stable release

Once an RC is approved:

1. In **apl-core**, go to **Actions → Release create from branch**.
2. Set **Use workflow from** to `releases/vX.Y`.
3. **Clear the Pre-release checkbox.** The workflow strips the RC suffix and tags `vX.Y.0`.
4. Do a dry run, check the tag, then run it for real.

The workflow publishes the GitHub release, Docker image and Helm chart, and posts a release notification to Slack.

### 7. Complete the release notes

The workflow generates the **What has changed** section of the GitHub release automatically. Edit the release on GitHub and add the rest by hand:

1. **Summary:** a short description of the highlights of the release. Call out any breaking changes.
2. **App table:** render the table of updated apps and paste the output into the release notes:

   ```bash
   cd ci && npm run render-chart-version-changes -- <old-tag> <new-tag>
   # for example: npm run render-chart-version-changes -- v6.5.1 v6.6.0
   ```

3. **Internal component release notes:** add an `# Internal component release notes` section with links to the apl-api, apl-console and apl-tasks release notes, if those were released.

## Patch releases after GA

Use this to ship fixes for a release that is already out, for example `v6.6.0` → `v6.6.1`.

1. **Merge the fix to `main`** in the affected repositories.
2. **Component repositories:** cherry-pick into `releases/vX.Y`, push, and run **Release Software** on that branch (dry run first). This produces the next patch tag.
3. **apl-core:**
   1. Cherry-pick any apl-core fixes into `releases/vX.Y`.
   2. Bump the changed component versions in `versions.yaml` (`chore: versions`) and push.
   3. Run **Release create from branch** with **Pre-release** checked to create an RC for the patch, for example `v6.6.1-rc.1`, and test it.
   4. Run **Release create from branch** with **Pre-release** unchecked to publish `v6.6.1`.
4. **Complete the release notes** as described in [step 7](#7-complete-the-release-notes).

## Running the workflows from the GitHub CLI

Every workflow can also be started with `gh workflow run` instead of the web UI. `--ref` is the branch to run the workflow from (**Use workflow from** in the UI). The examples below are for apl-core.

```bash
# Cut a minor release branch from main (dry run first)
gh workflow run release-cut-branch.yml --ref main -f bump_type=minor -f dry_run=true
gh workflow run release-cut-branch.yml --ref main -f bump_type=minor -f dry_run=false

# Create an RC on releases/v6.6 (dry run first)
gh workflow run release-create-from-branch.yml --ref releases/v6.6 -f is_prerelease=true -f dry_run=true
gh workflow run release-create-from-branch.yml --ref releases/v6.6 -f is_prerelease=true -f dry_run=false

# Publish the stable release from the latest RC
gh workflow run release-create-from-branch.yml --ref releases/v6.6 -f is_prerelease=false -f dry_run=false
```

Check the result of a run with `gh run list --workflow <file>` and `gh run view <run-id> --log`.

## Things to keep in mind

- **Cherry-pick order matters.** Always cherry-pick oldest first, in the order the PRs were merged to `main`, to avoid conflicts and missing dependencies between commits.
- **`versions.yaml` must be fully pinned** on the release branch. Any `main` entry fails the semver check.
- **apl-tools and apl-tty** have no release branches of their own. Release them from apl-core's Actions tab.
