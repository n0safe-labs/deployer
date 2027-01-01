# @deployer/doctor

A single NestJS + Effect + nest-commander CLI for repository diagnostics.

```bash
bun run doctor nest scan
bun run doctor nest check
bun run doctor web check
bun run doctor docs check
bun run doctor contracts check
bun run doctor quality check
bun run doctor infra check
bun run doctor tests
bun run doctor architecture check
bun run doctor integration check
bun run doctor ci
```

The product test ratchet also executes the `@deployer/doctor` workspace `test`
script, so Doctor unit tests are not dispatched a second time. The root guard
Vitest suite runs separately through `check:guards:test`. The focused checks
remain independently runnable through their existing package scripts. The dispatcher groups them by domain and runs independent
checks with bounded concurrency. The CI jobs use `doctor:ci`, `doctor:tests`, `lint:architecture` (directly, not through Doctor), and (after the application build) `doctor:integration`.
The integration group stays sequential because later gates consume the build
artifacts produced earlier in that same job. The test group is serial by default;
its product test ratchet runs its own two-worker Turbo batch.

See [Nest Doctor](./src/nest/README.md) for analyzer-specific commands and
[the architecture guide](../../docs/architecture/nest-doctor.md) for rules,
configuration and analysis limitations.
