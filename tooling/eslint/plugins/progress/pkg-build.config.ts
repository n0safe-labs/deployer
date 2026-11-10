import { build } from '@deployer/pkg-build/config'

/**
 * Build configuration for `@deployer/config-eslint-plugins-progress`.
 *
 * A single-entry ESM plugin: ESLint loads it directly, so the output is flat
 * (`dist/index.mjs` — flat ESM keeps the `.mjs` extension) and the `exports` map
 * points at exactly that. `@deployer/bin-progress` stays external — it is the
 * plugin's declared dependency and is exported as raw TypeScript, so bundling it
 * in would duplicate the renderer the builder already ships.
 */
export default build({
    root: 'src',
    entries: ['index.ts'],
    formats: ['esm'],
    flat: true,
    target: 'node',
    splitting: false,
})
