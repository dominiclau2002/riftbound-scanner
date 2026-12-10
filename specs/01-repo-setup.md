# 01 Repo setup

## Goal

A private repo with the layout from `00-overview.md`, working test commands and a clasp link to a fresh Apps Script project bound to a new Google Sheet.

## Depends on

Nothing.

## Already done by the person

- Repo created and cloned (MIT license, `package.json` with `@google/clasp` as a dev dependency).
- New Google Sheet created (URL in `00-overview.md`).
- `clasp login` done on their machine. Claude Code never handles the Google password.

## Person does first

1. In the new sheet open Extensions > Apps Script once, so a bound project exists. Name it `riftbound-scanner`. Copy its Script ID from Project Settings and give it to Claude Code.
2. Make sure the Apps Script API is on at https://script.google.com/home/usersettings.

## Scope

- Update the existing `package.json` (keep name, repository and the clasp dev dependency): `"type": "module"`, `"license": "MIT"` (matches `LICENSE`), `"engines": {"node": ">=22"}`, remove `"main"`, no runtime dependencies, scripts:
  - `test`: `node --test 'sync/test/**/*.test.js' 'apps-script/test/**/*.test.js'` (Node 21+ treats positional args as globs; bare folder names fail with MODULE_NOT_FOUND)
  - `push`: `npx clasp push --force`
- `.gitignore`: `node_modules/`, `.env`, `*.log`, `.clasprc.json`, `snapshot*.json` (local debug output).
- `.clasp.json` with the Script ID and `"rootDir": "apps-script"`.
- `.claspignore` (repo root, patterns relative to `rootDir`) that pushes only `appsscript.json` and `*.gs`, so `apps-script/test/` never reaches the Apps Script project.
- `apps-script/appsscript.json`:
  - `"timeZone": "Asia/Singapore"`, `"runtimeVersion": "V8"`, `"exceptionLogging": "STACKDRIVER"`
  - `"webapp": {"executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS"}`
  - explicit `oauthScopes`: spreadsheets.currentonly, drive.file, script.external_request, script.scriptapp
- Empty placeholder folders with `.gitkeep`: `sync/test`, `apps-script/test`.
- `specs/` copied in as delivered.
- `README.md` stub with one line and a link to `specs/00-overview.md`.

## Out of scope

Any runtime code. Workflow files.

## Acceptance checks

- [ ] `npm test` runs and exits 0 with zero tests.
- [ ] `npm run push` uploads `appsscript.json` and the bound project in the browser shows the time zone `Asia/Singapore`.
- [ ] `git status` shows no secret or `.clasprc.json`.
- [ ] `drive.file` scope is used, not full `drive` (the script only touches files it creates).
