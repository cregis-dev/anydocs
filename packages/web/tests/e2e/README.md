# Studio Regression Tests

This directory holds the Playwright layer for repository acceptance checks. It is intentionally split between:

- shell and authoring journeys that exercise the Studio UI
- local API contract checks that verify the browser-facing filesystem bridge
- shared helpers under `tests/e2e/support/`

## Test Structure

```text
tests/e2e/
├── support/
│   └── studio.ts
├── blueprint-review-reader.spec.ts
├── studio-navigation-operations.spec.ts
├── studio.spec.ts
├── studio-authoring-flow.spec.ts
├── studio-local-api.spec.ts
├── studio-page-operations.spec.ts
├── studio-workflow-smoke.spec.ts
├── studio-block-editor.spec.ts
├── studio-save-integrity.spec.ts
├── reader-manual.spec.ts
└── README.md
```

## Prerequisites

1. Install Playwright browsers:

```bash
pnpm --filter @anydocs/web exec playwright install chromium
```

2. Start a Studio runtime only if you want to reuse an already running instance. In practice this usually means a CLI Studio server:

```bash
pnpm --filter @anydocs/cli cli studio examples/starter-docs
```

## Commands

Run the full Playwright suite:

```bash
pnpm --filter @anydocs/web test:e2e
```

Run the CLI Studio gate from the repository root. The helper resets the project directory. Always use a new temporary directory. The suite includes delayed save responses, approval changes, editing tables and code groups, plus multilingual build checks.

```bash
ANYDOCS_E2E_STUDIO_MODE=cli ANYDOCS_E2E_PROJECT_ROOT="$(mktemp -d)/studio" pnpm test:acceptance
```

With CLI mode unset, the web P0 command also checks that standalone development does not expose Studio or local editing APIs.

```bash
pnpm --filter @anydocs/web test:e2e:p0
```

Run only the local API contract regression:

```bash
pnpm --filter @anydocs/web test:api
```

Run a single spec:

```bash
npx playwright test tests/e2e/studio-authoring-flow.spec.ts
```

Run the Blueprint reader regression against an explicit preview:

```bash
ANYDOCS_DOCS_PROJECT_ROOT=/Users/shawn/workspace/code/anydocs/examples/page-template-docs node packages/web/scripts/gen-public-assets.mjs preview --hostname 127.0.0.1 --port 4010
STUDIO_SKIP_WEBSERVER=1 DOCS_PREVIEW_URL=http://127.0.0.1:4010/en/blueprint-review npx playwright test tests/e2e/blueprint-review-reader.spec.ts
```

Open Playwright UI:

```bash
pnpm --filter @anydocs/web test:ui
```

## Product manual reader

Run the following commands from the repository root. Use a fresh fixture directory to avoid changing a documentation project. This exercises the published reader with a real CLI search index. The optional Ask endpoint is simulated in the browser.

```bash
pnpm --filter @anydocs/web exec playwright install chromium firefox webkit
pnpm --filter @anydocs/core build
pnpm --filter @anydocs/editor build
WORK_DIR="$(mktemp -d)"
node packages/web/tests/fixtures/reader-manual.mjs "$WORK_DIR/manual"
pnpm --filter @anydocs/cli cli build "$WORK_DIR/manual" --output "$WORK_DIR/site"
python3 -m http.server 4333 --bind 127.0.0.1 --directory "$WORK_DIR/site"
```

Use a second terminal to run the browser checks.

```bash
ANYDOCS_MANUAL_URL=http://127.0.0.1:4333 pnpm --filter @anydocs/web test:reader
```

To test live preview, stop the static server with Ctrl+C, then start the preview in the first terminal. Run the same checks in the second terminal. Append `--project=chromium` for a single engine.

```bash
pnpm --filter @anydocs/cli cli preview "$WORK_DIR/manual" --no-open --port 4333
```

### Product manual review cases

For the expanded checks, build the editor and core as above, then use a new directory. The fixture adds simplified Chinese, an invalid JSON file, invalid metadata, unpublished and unapproved pages, unsupported legacy blocks, and old links that must stay inert. Warnings about skipped files in this fixture are intentional. The scan checks file paths and content, published page IDs, breadcrumbs and every section link from the two search formats and MCP.

```bash
WORK_DIR="$(mktemp -d)"
node packages/web/tests/fixtures/reader-manual.mjs "$WORK_DIR/review" classic-docs --review
pnpm --filter @anydocs/cli cli build "$WORK_DIR/review" --output "$WORK_DIR/site"
node packages/web/tests/fixtures/check-reader-export.mjs "$WORK_DIR/site"
python3 -m http.server 4333 --bind 127.0.0.1 --directory "$WORK_DIR/site"
```

Run in a second terminal, once against the static server and again against `cli preview "$WORK_DIR/review" --no-open --port 4333` after stopping the static server.

```bash
ANYDOCS_MANUAL_URL=http://127.0.0.1:4333 ANYDOCS_REVIEW_CASES=1 pnpm --filter @anydocs/web test:reader
```

To check Atlas, repeat the build and scan with a fresh directory and theme `atlas-docs`. Select the shared Reader cases for each server. The homepage, navigation merging and Ask AI workflows in this fixture are specific to Classic Docs.

```bash
ANYDOCS_MANUAL_URL=http://127.0.0.1:4333 ANYDOCS_REVIEW_CASES=1 pnpm --filter @anydocs/web test:reader -g 'unsupported destinations|list, quote|broken sources|Markdown-only|exported table markup|06 · an approved|06/14 ·|07/10 ·|07 · a failed|table filters|canonical page|formatted and repeated|list and heading hierarchy|adjacent end sections|same-page search.*Ask off|selecting Mixed'
```

To check the shortcut and hydration when Ask AI is enabled at build time, build the same Classic fixture with the local path below. Serve this export on port 4334, then run the test command in a separate terminal. These cases open the dialog without submitting a question.

```bash
NEXT_PUBLIC_ANYDOCS_ASK_URL=/ask-api pnpm --filter @anydocs/cli cli build "$WORK_DIR/review" --output "$WORK_DIR/ask-site"
python3 -m http.server 4334 --bind 127.0.0.1 --directory "$WORK_DIR/ask-site"
# In a separate terminal
ANYDOCS_MANUAL_URL=http://127.0.0.1:4334 ANYDOCS_BUILD_ASK=1 pnpm --filter @anydocs/web test:reader -g 'build-time Ask'
```

## Coverage Model

`@p0`

- welcome-screen entry into Studio
- open external project
- create, edit, publish, and delete pages in Studio
- create and edit navigation groups and external links
- preview/build flows and generated artifact checks
- supported Yoopta block regression coverage for seeded documents
- local authoring API contract checks

`@p1`

- explicit preview smoke checks
- structured error handling for missing pages

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `STUDIO_URL` | `http://127.0.0.1:3000` | Base URL for the local Studio server |
| `ANYDOCS_E2E_PROJECT_ROOT` | `packages/.tmp/playwright-anydocs-project` equivalent under repo root | External project root used by the tests |
| `ANYDOCS_MANUAL_URL` | unset | Local URL for the generated reader manual fixture, required by `test:reader` |
| `ANYDOCS_REVIEW_CASES` | unset | Set to `1` only for the synthetic `--review` fixture |
| `ANYDOCS_BUILD_ASK` | unset | Set to `1` only for the Classic export built with an Ask endpoint |
| `DOCS_PREVIEW_URL` | unset | Optional explicit reader preview URL for smoke validation |
| `STUDIO_SKIP_WEBSERVER` | unset | Reuse an already running Studio server when set to `1` |

## Notes

- The support layer is based on stable `data-testid` hooks rather than CSS selectors.
- Browser tests intentionally avoid page-object indirection and keep assertions explicit in the spec bodies.
- `studio-local-api.spec.ts` uses Playwright's `request` fixture so API regressions can be caught without a full browser journey.
- By default the Playwright config starts `pnpm dev` automatically; set `STUDIO_SKIP_WEBSERVER=1` only when you are intentionally reusing an existing server.
- The default Playwright web server behavior depends on `ANYDOCS_E2E_STUDIO_MODE`: `cli` starts the CLI Studio helper, otherwise it falls back to plain `pnpm dev` for standalone 404 assertions.
- `blueprint-review-reader.spec.ts` is an explicit preview smoke test for reader-only routes, so it expects `DOCS_PREVIEW_URL` to point at a running docs preview.
