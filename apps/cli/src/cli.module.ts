import {
    createModuleContext,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'

import { clientServicesModule } from './client/client-services.module'
import { ClientCommandsModule } from './commands/client/client-commands.module'
import { LocalCommandsModule } from './commands/local/local-commands.module'
import { RuntimeCommandsModule } from './commands/runtime/runtime-commands.module'
import { SetupCommandsModule } from './commands/setup/setup-commands.module'
import { localServicesModule } from './local/local-services.module'
import { cliRuntimeModule } from './runtime/cli-runtime.module'
import { EffectCommandModule } from './runtime/command/effect-command'

import type { DeployerConfig } from './runtime/config/config'

/**
 * The CLI composition root: the same module pattern as the API services.
 * `main.ts` runs `assertRequirementsMet(cliModule(config))` before boot.
 */
export function cliModule(config: DeployerConfig) {
    return class CliModule extends createModuleContext({
        imports: [
            EffectRuntimeModule,
            EffectHostModule,
            EffectCommandModule,
            cliRuntimeModule(config),
            LocalCommandsModule,
            ClientCommandsModule,
            RuntimeCommandsModule,
            SetupCommandsModule,
            localServicesModule(config),
            clientServicesModule(config),
        ],
    }) {}
}
