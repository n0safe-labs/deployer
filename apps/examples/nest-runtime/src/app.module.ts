import { createModuleContext, EffectRuntimeModule } from '@deployer/nest-effect'

import { RuntimeModule } from './runtime/runtime.module'
import { RuntimeTransportModule } from './transport/runtime-transport.module'

export class AppModule extends createModuleContext({
    imports: [
        // Bare class, as relay/health: the global EffectRuntimeModule supplies the EffectRuntime token effectHostProvider() injects.
        EffectRuntimeModule,
        // Domain and its app-owned binding both belong in the root graph; the domain importing its transport would be backwards/circular.
        RuntimeModule,
        RuntimeTransportModule,
        // No EffectHostModule here: the transport module provides effectHostProvider() itself, so a second host would duplicate it.
    ],
}) {}
