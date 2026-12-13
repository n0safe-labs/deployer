import { createModuleContext } from '@deployer/nest-effect'

import { ConfigureCommand } from './configure.command'
import { InstallCommand } from './install.command'
import { JoinCommand } from './join.command'

/**
 * Setup/configurator commands (install, configure, join) land here. The module
 * exists so the root already imports the scope.
 */
export class SetupCommandsModule extends createModuleContext({
    providers: [InstallCommand, ConfigureCommand, JoinCommand],
}) {}
