import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/runtime-protocol`. */
export default build({
    root: '.',
    entries: ['index.ts'],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: [
        '@deployer/runtime-app-contracts',
        '@orpc/contract',
        '@orpc/openapi',
        '@orpc/zod',
        'zod',
    ],
})
