import { createModuleContext } from '@deployer/nest-effect'

import { ConfigureCommand } from './configure.command'
import { JoinCommand } from './join.command'

/**
 * Setup/configurator commands (start, configure, join, upgrade) land here in
 * the next phase. The module exists so the root already imports the scope.
 */
export class SetupCommandsModule extends createModuleContext({
    providers: [ConfigureCommand, JoinCommand],
}) {}
