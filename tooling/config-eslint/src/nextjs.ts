import workspace from '@n0safe-labs/config-eslint/nextjs'

import { bindDefaults } from './options'

/** `@n0safe-labs/config-eslint/nextjs` with Deployer's import-order scopes, aliases and UI imports bound. */
export default bindDefaults(workspace, '@deployer/config-eslint/nextjs')
