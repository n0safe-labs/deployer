import { build } from '@n0safe-labs/pkg-build/config'

/**
 * Build configuration for `@deployer/config-eslint`.
 *
 * Flat ESM bundles for Node: the presets, and the module-graph gate (the rules plus the
 * child process, `architecture-facts`, that computes their facts with the TypeScript 7.1 API;
 * `facts-client` looks for `architecture-facts.mjs` right next to the bundle).
 */
export default build({
    root: 'src',
    entries: [
        'index.ts',
        'library.ts',
        'nextjs.ts',
        'react.ts',
        'nestjs.ts',
        'architecture.ts',
        'architecture-facts.ts',
    ],
    formats: ['esm'],
    flat: true,
    target: 'node',
    splitting: false,
})
