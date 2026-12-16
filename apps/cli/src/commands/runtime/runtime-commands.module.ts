import { createModuleContext } from '@deployer/nest-effect'

import {
    RuntimeCallCommand,
    RuntimeCommand,
    RuntimeInfoCommand,
    RuntimeWhoamiCommand,
} from './runtime.commands'

/** Nest discovery surface: local runtime debug command classes only. */
export class RuntimeCommandsModule extends createModuleContext({
    providers: [
        RuntimeCommand,
        RuntimeInfoCommand,
        RuntimeWhoamiCommand,
        RuntimeCallCommand,
    ],
}) {}
