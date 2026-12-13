import { build } from '@n0safe-labs/pkg-build/config'

/**
 * Build configuration for `@deployer/runtime-sdk`.
 *
 * ESM only: the package is published as a modern, side-effect-free library.
 * `dist/esm/index.mjs` is the runtime entry; `dist/types/index.d.ts` is emitted
 * from the same source tree by the `--types` pass.
 */
export default build({
    formats: ['esm'],
    target: 'node',
    external: [
        '@deployer/runtime-app-contracts',
        '@orpc/client',
        '@orpc/contract',
        '@orpc/openapi',
    ],
})
