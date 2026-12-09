/**
 * Workload egress — re-exported from the node-agent contracts package.
 *
 * The renderer and the policy-label parser live in `@deployer/node-agent-contracts/node/egress-rules`
 * so the runtime (which labels the workload) and the node agent (which installs the chain) render
 * ONE program from ONE source. This module stays the importer-facing path for the code that already
 * reaches the shared egress module; it deliberately contains no rules of its own.
 *
 * NOTE: `apps/api/shared/package.json` must declare `"@deployer/node-agent-contracts": "*"`; the
 * dependency is reported as an integration step because this workstream does not own that file.
 */
export * from '@deployer/node-agent-contracts/node/egress-rules'
