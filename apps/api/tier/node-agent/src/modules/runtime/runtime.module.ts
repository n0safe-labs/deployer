import { createModuleContext } from '@deployer/nest-effect'

import { AgentLocalModule } from '../../local/agent-local.module'
import { MeshDomainModule } from '../mesh/mesh.module'
import { RuntimeController } from './controllers/runtime.controller'
import { RuntimeService } from './services/runtime.service'

/**
 * The runtime domain: the Unix-socket controller and the service it yields,
 * over the mesh directory the mesh domain owns.
 *
 * `RuntimeController` is exported alongside the service even though it is no
 * Effect service: the app-owned transport module imports this module and
 * injects the controller to assemble its router, and Nest only exposes what
 * a module exports. (Type-level, a plain class contributes nothing to the
 * importer's Effect services — the export is a Nest DI fact, not an Effect
 * one.)
 *
 * `MeshDomainModule` is imported so `RuntimeService` can delegate to
 * `MeshDirectory`. Its class passes no extra service keys to
 * `createModuleContext` — it satisfies its own controllers from its own
 * providers plus the `AgentLocalModule` import — so this module declares
 * none either.
 *
 * Resolution of `MeshDirectory`, `MeshDirectoryRepository` and `MeshClock`
 * at runtime relies on the app-wide `host.context()` collection, which scans
 * every Nest provider regardless of module exports — the same path the mesh
 * transport uses for `MeshDomainModule`-private tags. Type-level visibility
 * is stricter: `MeshDomainModule` currently declares `exports: []`
 * (mesh.module.ts:315), so importing it grants none of those tags and the
 * requirement gate forwards them unmet to the root. Exporting them from
 * `MeshDomainModule` is the tracked out-of-scope follow-up.
 * `NodeIdentity` needs no such luck: `AgentLocalModule` exports it, so the
 * explicit import below makes it visible here (its runtime `Global()` marks
 * no type-level global flag).
 */
export class RuntimeModule extends createModuleContext({
    imports: [MeshDomainModule, AgentLocalModule],
    controllers: [RuntimeController],
    // Nest requires an exported token to be a provider of the module; the
    // controller is stateless (procedures resolve RuntimeService via
    // Effect/context at request time), so a provider instance beside the
    // controller registration is harmless.
    providers: [
        { provide: RuntimeService, useClass: RuntimeService.live },
        RuntimeController,
    ],
    exports: [RuntimeService, RuntimeController],
}) {}
