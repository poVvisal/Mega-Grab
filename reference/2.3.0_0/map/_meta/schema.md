# System Map Schema

## Closed node types

- `object` — A durable module, entrypoint, or state store in `2.3.0_0/`. Template: [object.md](../_templates/object.md).
- `process` — A repeating cross-context movement (Input -> Movement -> Output). Template: [process.md](../_templates/process.md).

## Status values

- `stub` — Frontmatter and title only; not yet verified against source.
- `verified` — Backed by source citations and `verified_at` date.
- `stale` — Source changed after `verified_at`; re-verify before relying on Hits/Does not hit.
