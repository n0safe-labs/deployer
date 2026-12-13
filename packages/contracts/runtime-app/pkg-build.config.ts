import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/runtime-app-contracts`. */
export default build({
    root: '.',
    entries: ['index.ts'],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: [
        '@deployer/orpc-utils',
        '@orpc/contract',
        '@orpc/openapi',
        '@orpc/shared',
        'zod',
    ],
})
