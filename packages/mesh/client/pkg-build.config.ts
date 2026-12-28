import { build } from '@n0safe-labs/pkg-build/config'

/**
 * Build configuration for `@deployer/mesh-client`.
 *
 * Sourcemaps disabled: Bun 1.4.4 chunked linked-map decoder warns
 * `UnsupportedFormat` in node-agent (local Bun 1.4.6 decodes fine). Remove
 * `sourcemap: 'none'` once the pinned Bun is fixed.
 */
export default build({ sourcemap: 'none' })
