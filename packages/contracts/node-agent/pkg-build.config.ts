import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/node-agent-contracts`. */
export default build({
    root: '.',
    entries: ['index.ts'],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: ['@orpc/client', '@orpc/contract', '@orpc/shared', 'zod'],
})
