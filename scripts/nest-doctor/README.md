# nest-doctor

Repository-wide NestJS diagnostics for Deployer.

~~~bash
bun run nest-doctor scan
bun run nest-doctor scan --project svc-orchestrator
bun run nest-doctor graph
bun run nest-doctor scan --format json
bun run nest-doctor scan --format sarif
bun run nest-doctor references ServiceClients
bun run nest-doctor explain NDI-001
bun run nest-doctor logs --file /tmp/nest.log
~~~

See the architecture guide at docs/architecture/nest-doctor.md for rule semantics, Effect integration, configuration and limitations.
