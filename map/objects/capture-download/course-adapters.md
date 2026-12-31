---
type: object
cluster: capture-download
universe: live
status: verified
path: src/courses/adapters.js
anchor: "globalThis.__LGH_COURSES__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_COURSES__ consumed by src/engine.js in top-level allowlisted tabs"
  - "Udemy same-origin curriculum API, Hotmart __NEXT_DATA__, Teachable/Thinkific/Kajabi/Kiwify/Skool DOM"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
  - src/firefox-chrome-shim.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Course Adapters

Tier 2 in-browser LMS course adapters and document attachment scanner (`src/courses/adapters.js`, exported as `window.__LGH_COURSES__`).

## Why this shape

Course platforms (Udemy, Hotmart, Teachable, Thinkific, Kajabi, Kiwify, Skool) organize lessons and attachments (`.pdf`, `.zip`, `.pptx`, `.docx`, `.xlsx`, `.vtt`, `.srt`) in same-origin curriculum APIs or inline page state rather than active `<video>` tags. Isolating LMS adapters keeps platform-specific parsing modular and strictly scoped to authenticated allowlisted top frames.

## Shape & constraints

- Guarded by `if (typeof globalThis !== "undefined" && globalThis.__LGH_COURSES__) return;`.
- Never bypasses DRM or authentication — reads only the current signed-in tab's DOM, `__NEXT_DATA__`, and same-origin authenticated APIs.
- Exports `detectCoursePlatform`, `scanDocumentAttachments`, and `scanCoursePage`.
- Feeds lazy course lessons and attachments into `registerLazyCourseLesson` and `registerAttachmentUrl` in `src/engine.js`.

## Connected to

- **owns:** `window.__LGH_COURSES__` LMS extractors and generic attachment scanner.
- **owned-by:** Injected into allowlisted tabs by `src/background.js`.
- **joins:** `src/engine.js` (caller), `src/embed-extractors.js` (course pages often embed Vimeo/Wistia/Bunny players).
- **looks-like-but-is-not:** `src/embed-extractors.js` (video player hosts, not course curricula/attachments).

## Surfaces

| Surface | Role |
|---|---|
| `src/engine.js` | Calls `window.__LGH_COURSES__.scanCoursePage` on allowlisted top frames |

## See

- Source: `src/courses/adapters.js`
