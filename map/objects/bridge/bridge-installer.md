---
type: object
cluster: bridge
universe: live
status: verified
path: bridge/install-host.mjs
anchor: "export function computeInstallPlan("
public: true
depends_on:
  - src/shared/bridge-protocol.js
indirect_hits:
  - "Writes bridge/megagrab-host.cmd (.sh) and per-OS Chrome/Edge/Firefox NativeMessagingHosts manifests"
  - "Windows HKCU Registry keys under Chrome, Edge, and Mozilla NativeMessagingHosts (no admin needed)"
does_not_hit:
  - src/background.js
  - scripts/build.mjs
test_path: "tests/phase5-bridge.test.mjs"
last_verified: 2027-01-01
---

# Native Host Installer

Cross-platform zero-dependency installer (`bridge/install-host.mjs`) registering `com.megagrab.bridge` for Chrome, Edge, and Firefox (`mega-grab@mega-grab.local`) on Windows, macOS, and Linux.

## Why this shape

Browser Native Messaging requires OS-specific manifest locations and (on Windows) `HKCU` registry entries pointing to an executable wrapper. A deterministic `computeInstallPlan()` + `--dry-run` + `--uninstall` flow keeps installation auditable and reversible without admin privileges.

## Shape & constraints

- Validates `--chrome-id` (`^[a-p]{32}$`) when targeting Chrome or Edge.
- Supports `--browser=all|chrome|edge|firefox`, `--node-path=<path>`, `--dry-run`, and `--uninstall`.
- Generated launchers (`bridge/megagrab-host.cmd`/`.sh`) are gitignored.

## Connected to

- **owns:** `computeInstallPlan`, OS launcher & manifest registration.
- **owned-by:** Invoked manually by the user per `bridge/bin/README.md`.
- **joins:** `bridge/host.mjs`, `bridge/bin/README.md`, `manifests/firefox.json` (`mega-grab@mega-grab.local`).
- **looks-like-but-is-not:** `scripts/build.mjs` (extension bundler).

## Surfaces

| Surface | Role |
|---|---|
| End user setup CLI | One-time local Native Messaging registration |

## See

- Source: `bridge/install-host.mjs`
