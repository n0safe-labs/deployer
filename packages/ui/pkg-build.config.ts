import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/ui` (Deployer-specific UI). */
export default build({
    root: 'src',
    entries: ['index.ts'],
    include: ['components'],
    variants: ['development', 'production'],
})
