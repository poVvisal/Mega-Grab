# System Map Schema

Closed set of node types for `youtube_video_downloader_17.9.13_crosspilot/map/`.

## Node types

| `type:` | Folder | Meaning |
|---|---|---|
| `object` | `objects/<cluster>/` | A durable module, runtime layer, or external integration |
| `process` | `processes/` | A cross-context flow (`Input -> Movement -> Output`) |

## Status values

- `stub`: frontmatter/skeleton only; not yet verified against source.
- `verified`: verified against source files on disk with `verified_at` and citations.
- `stale`: source changed after `verified_at`; needs re-verification.

## Universe values (on `object` cards)

- `live`: active on the main path.
- `leftover`: present on disk, peripheral or legacy.
- `ghost`: referenced but not wired.
