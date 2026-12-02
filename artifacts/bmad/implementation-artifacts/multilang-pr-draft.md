# feat(i18n): support zh-Hans and zh-Hant documentation

## Summary

Support English, Simplified Chinese (`zh-Hans`), and Traditional Chinese (`zh-Hant`) documentation projects across Core, CLI, MCP, Studio, and the Reader. Product manuals can enable `en,zh-Hans,zh-Hant`, while API documentation can enable only `en,zh-Hans`.

- Preserve legacy `zh/en` projects and the default `init` behavior. Accept legacy workflow language lists when they cover the project's enabled languages.
- Use CJK tokenization for both Chinese variants, preserve language-aware routes, and localize Reader, search, Ask AI frontend, and API reference labels.
- Let Studio edit top navigation labels for every enabled language, including conversion of shared string labels without losing the other languages.
- Resolve language switches against published translations by page ID, with a matching-slug or language-home fallback. Share the behavior between Atlas desktop/mobile menus and the reader sidebar; verify API reference destinations before navigating.
- When enabling a language in an existing project, seed only missing required top navigation groups. Preserve authored pages, navigation, custom titles, and disabled-language files; keep invalid group references rejected before writes.
- Cover three-language manuals, two-language API docs, existing-project upgrades, localized slugs, draft translations, mobile switching, and actual OpenAPI search/navigation in browser acceptance cases. Run both standalone Web and CLI Studio P0 profiles in CI.
- Include Atlas, Ask AI, and Blueprint helper tests in the default unit-test command and CI Quality job.
- Document language setup and include local verification screenshots.

## Risk

- Language codes and paths are case-sensitive: use `zh-Hans` and `zh-Hant` exactly. Existing `zh` content remains compatible; preparing or migrating translated business content is a separate site task.
- Newly enabled languages get empty required groups, not copied or automatically published translations. Missing published translations return readers to the target language home.
- This feature PR does not bump package versions. npm consumers need a separate release, or sites can pin a source revision containing the change, then rebuild and deploy.
- Ask AI frontend localization and language forwarding are covered by this change. Live `anydocs-ask` retrieval, answer language, and production deployment need separate integration verification when enabled.
- The CI job keeps its existing `Acceptance` name and now runs both runtime profiles.

## Validation

- [x] `pnpm lint` — 0 errors, 15 warnings.
- [x] `pnpm typecheck` — all 7 workspace packages passed.
- [x] `pnpm test` (included in `pnpm test:acceptance`) — 680 passed, 2 existing skips.
- [x] `ANYDOCS_E2E_STUDIO_MODE=cli pnpm test:acceptance` — unit tests passed; 11 browser cases passed, 5 skipped (4 standalone-only cases and the existing block-editor placeholder).
- [x] `pnpm --filter @anydocs/web test:e2e:p0` — standalone Web profile: 4 passed, 12 skipped (11 CLI Studio cases and the existing block-editor placeholder).
- [x] `pnpm build` — all 7 workspace packages passed.
- [x] `pnpm --filter @anydocs/cli test:package` — 2 passed after the fresh build.

These checks were rerun on the final local source on 2026-12-02 (Node 24.14.1, pnpm 9.0.0). Local results, existing skip reasons and lint warnings, and rollout boundaries are recorded in `artifacts/bmad/test-artifacts/multilang-readiness-2026-12-02.md`. Remote CI uses Node 22 and has not run for these unsubmitted changes.

## Screenshots / Recordings

Screenshots from generated local test projects are included in `artifacts/bmad/test-artifacts/multilang-2026-12-01/`:

- `studio-three-language-navigation.png`: three independently persisted top navigation labels.
- `reader-simplified.png` and `reader-traditional.png`: localized Reader routes and navigation.
- `reader-traditional-search.png`: Traditional Chinese body-text search results.

These are local fixture screenshots, not production-site verification.

The 2026-12-02 regression screenshot `artifacts/bmad/test-artifacts/multilang-2026-12-02/reader-translated-slug.png` shows a Traditional Chinese translation opened through its own localized slug.

## Issue / Context

Business requirement: product manuals need English, Simplified Chinese, and Traditional Chinese; API documentation needs English and Simplified Chinese. Legacy projects using `zh/en` must keep working.
