# Nest Doctor

Run from the Deployer workspace root:

```bash
bun run doctor nest scan
bun run doctor nest scan --project svc-orchestrator
bun run doctor nest graph
bun run doctor nest scan --format json
bun run doctor nest scan --format sarif
bun run doctor nest references ServiceClients
bun run doctor nest explain NDI-001
bun run doctor nest logs --file /tmp/nest.log
bun run doctor nest check
```

The scanner is static and report-only by default. Use `--fail-on error` or
`--fail-on warning` when you deliberately want to gate a local command.
It does not execute dynamic modules or bootstrap application containers.
