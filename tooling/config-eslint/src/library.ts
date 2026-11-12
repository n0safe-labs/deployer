import workspace from '@n0safe-labs/config-eslint/library'

import { bindDefaults } from './options'

/** `@n0safe-labs/config-eslint/library` with Deployer's import-order scopes, aliases and UI imports bound. */
export default bindDefaults(workspace, '@deployer/config-eslint/library')
