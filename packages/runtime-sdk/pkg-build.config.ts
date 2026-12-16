import { build } from '@n0safe-labs/pkg-build/config'

/**
 * Build configuration for `@deployer/runtime-sdk`.
 *
 * ESM only: the package is published as a modern, side-effect-free library.
 * `dist/esm/index.mjs` is the runtime entry; `dist/types/index.d.ts` is emitted
 * from the same source tree by the `--types` pass. Only the public `@orpc/*`
 * packages stay external; private workspace packages are bundled.
 */
export default build({
    formats: ['esm'],
    target: 'node',
    external: ['@orpc/client', '@orpc/contract', '@orpc/openapi'],
})
