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
bun run doctor ci
```

The focused checks remain independently runnable through their existing
package scripts. The dispatcher groups them by domain and runs independent
checks with bounded concurrency. CI calls `doctor:ci` instead of maintaining
a long, serial list of individual package scripts.

See [Nest Doctor](./src/nest/README.md) for analyzer-specific commands and
[the architecture guide](../../docs/architecture/nest-doctor.md) for rules,
configuration and analysis limitations.
