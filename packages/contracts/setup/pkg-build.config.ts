import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/setup-contracts`. */
export default build({
    root: '.',
    entries: ['index.ts'],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: [
        '@orpc/contract',
        '@orpc/shared',
        'zod',
        '@deployer/contracts-entities',
    ],
})
