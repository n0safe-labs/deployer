import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/config-vitest`. */
export default build({
    root: 'src',
    formats: ['esm', 'cjs'],
})
