# Confirm absence before creating a 1Password item

This ExecPlan follows .agent/PLANS.md. Keep Progress, Surprises & Discoveries, Decision Log, and Outcomes & Retrospective current as work proceeds.

## Purpose / Big Picture

Publishing env files should update the existing 1Password item or create it once when the CLI can establish that it is absent. Issue #16 describes a duplicate created because the publisher treated every failed read as a missing item. A failed or invalid lookup should leave the vault untouched and exit with a diagnostic.

## Progress

- [x] (2026-11-30 02:12Z) Read issue #16 and traced the publisher's lookup and write paths.
- [x] (2026-11-30 02:14Z) Required verified absence for creation and validated item lookup responses.
- [x] (2026-11-30 02:14Z) Passed all 19 mocked CLI tests and a strict TypeScript check.

## Surprises & Discoveries

- 1Password CLI 2.32.1 documents title and ID lookup, but it exposes no dedicated missing-item exit code. Its general item list covers readable items and needs `--include-archive` to cover archived items.

## Decision Log

- Decision: Require both the specific CLI missing-item diagnostic and a successful item listing with no matching title or ID.
  Rationale: A shared exit status cannot distinguish absence from an ambiguous title, an access failure, or a network error. A listing can also catch an existing item the initial lookup did not resolve.
  Date/Author: 2026-11-30 / Codex

## Outcomes & Retrospective

The publisher stops on lookup errors and invalid CLI data. The mocked CLI confirmed that a genuine miss issues one create and that a valid lookup updates the fetched ID while preserving unrelated fields.

## Context and Orientation

`scripts/publish-1password-secrets.ts` reads `.env.local` and `.env.cli` in the working directory, then publishes their values to a 1Password item. It uses a private temporary JSON template for the create or edit and removes that template afterward. The repo ships a standalone TypeScript script run through `tsx`.

## Plan of Work

In `scripts/publish-1password-secrets.ts`, distinguish command failures from JSON and shape failures. Allow only the recognized missing-item response to proceed to an uncached item listing. Stop if the listing fails, contains invalid data, or contains a matching item. Use the validated ID from a successful get to target edits. Add regression cases in `tests/publish-1password-secrets.test.mjs` that exercise the command through its normal entry point.

## Concrete Steps

From the repository root, run:

    npx --yes --package=tsx -- tsx --test tests/publish-1password-secrets.test.mjs
    git diff --check

The first command runs the publisher against a fake CLI with temporary env files. The second should exit cleanly with no output.

Type-check the standalone script from the repository root with temporary dependencies:

    typecheck_dir=$(mktemp -d)
    npm install --silent --prefix "$typecheck_dir" typescript @types/node@24
    "$typecheck_dir/node_modules/.bin/tsc" --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext --typeRoots "$typecheck_dir/node_modules/@types" --types node "$PWD/scripts/publish-1password-secrets.ts"

## Validation and Acceptance

Assert a nonzero exit and no create or edit after ambiguous, transient, authentication or access, malformed JSON, or invalid-shape lookup errors. Assert the same outcome when listing fails or returns a match or invalid data. Verify the order of get, list, and the one create for a missing item. Verify that a valid get edits the fetched ID and preserves unrelated fields. Verify that the dry run makes no CLI calls.

## Idempotence and Recovery

A rerun performs a fresh lookup before writing. The listing covers items visible to the current account. The CLI provides no atomic create-if-absent operation, so concurrent runs can both observe absence before either creates. The tests use synthetic values and do not require a 1Password session.

## Artifacts and Notes

The mocked CLI suite reported 19 passed and 0 failed. Strict TypeScript checking and `git diff --check` both exited 0.

See [issue #16](https://github.com/clyons/agent-starter-kit/issues/16) and the [1Password CLI item reference](https://www.1password.dev/cli/reference/management-commands/item).

## Interfaces and Dependencies

The publisher keeps its existing arguments and JSON report. It uses the installed 1Password CLI v2. The regression tests use the Node.js test runner and `tsx`.

## Change Log

- 2026-11-30 — Created the plan from the repository template.
- 2026-11-30 — Recorded the implementation and validation results.
