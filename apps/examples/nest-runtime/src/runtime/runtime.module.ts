import { createModuleContext } from '@deployer/nest-effect'

import { RuntimeController } from './controllers/runtime.controller'
import { RuntimeService } from './services/runtime.service'

/**
 * The runtime example domain: the controller and the in-memory service it
 * yields, claimed exactly as health's module claims its own.
 *
 * `RuntimeController` is exported alongside the service even though it is no
 * Effect service: the app-owned transport module imports this module and
 * injects the controller to assemble its router, and Nest only exposes what
 * a module exports. (Type-level, a plain class contributes nothing to the
 * importer's Effect services — the export is a Nest DI fact, not an Effect
 * one.)
 */
export class RuntimeModule extends createModuleContext({
    controllers: [RuntimeController],
    // Nest requires an exported token to be a provider of the module; the
    // controller is stateless (procedures resolve RuntimeService via
    // Effect/context at request time), so a provider instance beside the
    // controller registration is harmless.
    providers: [
        RuntimeController,
        { provide: RuntimeService, useClass: RuntimeService.live },
    ],
    exports: [RuntimeService, RuntimeController],
}) {}
