# Claude Code Repository Rules

Follow all rules in [`AGENTS.md`](./AGENTS.md). In particular:

1. **Add test cases for every change.** Every feature, bug fix, or behavior change must add new automated test case(s) and pass the test suite before committing or merging.
2. **Never modify or overwrite existing test cases without explicit user approval.** Do not edit, weaken, skip, delete, or overwrite existing tests, assertions, or snapshots. If an intentional change requires updating an existing test, stop, list the exact test file(s) and test case(s), explain why, and wait for explicit user approval before modifying them.
