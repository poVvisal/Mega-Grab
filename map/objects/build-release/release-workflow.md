---
type: object
cluster: build-release
universe: live
status: verified
path: .github/workflows/release.yml
anchor: "name: Build & Release"
public: true
depends_on:
  - manifests/base.json
  - scripts/check.mjs
  - scripts/build.mjs
indirect_hits:
  - "External consumer: GitHub Actions on branch main, tags v*, pull_request, and workflow_dispatch"
  - "Publishes dist/*.zip, dist/*.xpi, and dist/SHA256SUMS.txt to GitHub Releases"
does_not_hit:
  - src/engine.js
  - src/ui.js
  - src/telegram/content.js
test_path: ""
last_verified: 2026-12-31
---

# CI Build & Release Workflow

GitHub Actions workflow running `npm run check`, `npm run pack`, archive integrity & `SHA256SUMS.txt` verification, and GitHub Release publishing (`.github/workflows/release.yml`).

## Why this shape

Automating archive testing (`unzip -t`, `manifest.json` presence), SHA-256 checksums, and release uploads directly from `manifests/base.json`'s `version` ensures every tagged release is reproducible and passes both Node and ICM System Map checks before publishing.

## Shape & constraints

- Runs on `ubuntu-latest` with Node.js 22 (and system `python3` for `map/_tools/`).
- Computes release tag `v<version>` directly from `manifests/base.json` unless overridden by a `v*` git tag or `workflow_dispatch` input.
- Skips GitHub Release publication on `pull_request` events while still executing `npm run check`, `npm run pack`, and archive checks.

## Connected to

- **owns:** Automated CI verification and GitHub Release publishing.
- **owned-by:** Repository `.github/workflows/`.
- **joins:** `manifests/base.json`, `scripts/check.mjs`, `scripts/build.mjs`, `package.json`.
- **looks-like-but-is-not:** `scripts/build.mjs` (local packager invoked by this workflow).

## Surfaces

| Surface | Role |
|---|---|
| GitHub Actions (`push` to `main`, `v*` tags, PRs, manual dispatch) | Executes check, pack, verify, and publish steps |

## See

- Source: `.github/workflows/release.yml`
