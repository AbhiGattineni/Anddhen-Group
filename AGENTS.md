# Repository Rules for AI Agents

All automated coding agents and contributors working in this repository **must** follow these rules on every task.

## Mandatory Testing Policy

1. **Add test cases for every change.**
   - Every code change (new feature, bug fix, UI change, or backend/service update) **must** include new automated test case(s) verifying the added or fixed behavior.
   - Run the test suite (`CI=true npm test -- --watchAll=false`) and confirm all tests pass before committing, opening a PR, or merging.

2. **Explicit user approval is required before modifying or overwriting any existing test case.**
   - **Never** edit, weaken, delete, skip, or overwrite any existing test case (including existing assertions, test fixtures, mocks used by existing tests, or snapshots) without **explicit prior approval from the user**.
   - Adding **new** test files or appending **new** `it(...)` / `test(...)` blocks is required for new changes, provided existing test cases remain completely untouched.
   - If an intentional product or behavior change causes an existing test to fail or become outdated, you **must**:
     1. Stop before editing the existing test.
     2. List the exact test file(s) and test case name(s) that would be modified.
     3. Explain why each existing test needs to change.
     4. Wait for the user's explicit approval before modifying or overwriting it.

## Code Quality Checks

- Format changed files with Prettier (`npx prettier --write <files>`) and ensure ESLint passes with zero errors (`npx eslint <files>`).
- For Cloud Functions changes in `functions/`, verify syntax (`node --check functions/index.js`).
