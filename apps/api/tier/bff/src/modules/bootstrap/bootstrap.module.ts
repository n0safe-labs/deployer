import { registerSchemaCodecs } from '@/config/drizzle/schema-codecs'
import { BootstrapModule as CoreBootstrapModule } from '@/core/modules/bootstrap/bootstrap.module'

// Registered at MODULE LOAD, as every other app in this tier does: the column codecs run at QUERY
// time and the boot pipeline below queries during `onModuleInit`, before any later hook could
// register them. (The setup wizard and the default admin read and write sealed columns.)
registerSchemaCodecs()

/**
 * The restart-path boot coordinator, re-exported here so `bff.module.ts` has one place to
 * import it from.
 *
 * `BootstrapOrchestratorService` (swarm overlay, database probe, PENDING GLOBAL MIGRATIONS,
 * default admin) runs under an advisory lock on `onModuleInit`; without it a node whose wizard
 * wrote `setupState = "setup_done"` keeps an empty database and no service ever passes its
 * `migrations` preflight. It is `@Global()`, so importing it once is enough.
 *
 * It is the SHARED module, unchanged: bff adds nothing to the boot logic. It moves to the
 * orchestrator at phase 2 of docs/architecture/bff-migration.md.
 */
export const BootstrapModule = CoreBootstrapModule
