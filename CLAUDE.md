# CLAUDE.md

This repo is built with spec-driven development. Follow these rules in every session.

## How to work

1. Read `specs/00-overview.md` and `specs/STATUS.md` first. Always.
2. Work on exactly one stage: the first stage in `STATUS.md` that is not `done`.
3. Read only that stage's spec file. Do not open other stage specs unless the current spec names one under "Depends on" and you need a specific interface from it. Also read `specs/glossary.md` in stages 03, 07, 09 and 10, or whenever you meet a Riftbound term you do not know.
4. Implement only what the spec's "Scope" lists. Anything under "Out of scope" waits for its own stage.
5. Before calling a stage done, run every check under "Acceptance checks" and record the result in `STATUS.md` (date, pass or fail, notes).
6. If the spec is wrong or incomplete, stop and propose an edit to the spec. Do not silently change behavior that the spec defines.
7. Never put secrets in code, commits, logs or test fixtures. Secrets come only from GitHub Actions secrets or Apps Script Script Properties.

## Hard rules

- TCGCSV: every request sends the `User-Agent` defined in `00-overview.md`, waits at least 100 ms between requests and is made only from GitHub Actions. Apps Script never calls TCGCSV.
- The snapshot is written only by the ingest endpoint. Bot commands never modify it.
- Node code: Node 20+, ES modules, no runtime dependencies. Tests use `node --test`.
- Apps Script code: V8 runtime. Pure logic (parsing, search, formatting) must not touch Apps Script globals, so it can be tested in Node.
- DO NOT include any attribution to Claude in any commit message, code or PR logs.
