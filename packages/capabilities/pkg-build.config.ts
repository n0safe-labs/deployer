import { build } from '@n0safe-labs/pkg-build/config'

/**
 * `@deployer/capabilities` — the shared vocabulary (settings specs, predicates, impact types,
 * kind descriptors). Browser-safe: no Node built-ins, no Effect, no workspace dependency.
 */
export default build({
    target: 'node',
})
