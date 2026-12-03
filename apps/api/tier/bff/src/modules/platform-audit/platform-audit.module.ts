import { createGlobalModule } from '@deployer/nest-effect'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver'
import type { SessionResolverShape } from '@deployer/shared/core/modules/auth/orpc/session-resolver'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditController } from './controllers/platform-audit.controller'
import { PlatformAuditInterceptor } from './interceptors/platform-audit.interceptor'
import { PlatformAuditRepository } from './repositories/platform-audit.repository'
import { PlatformAuditService } from './services/platform-audit.service'

import type { PlatformAuditRepositoryShape } from './repositories/platform-audit.repository'
import type { PlatformAuditServiceShape } from './services/platform-audit.service'

/**
 * The platform audit log: its one writer, its reader, and the oRPC interceptor that feeds it.
 *
 * ── WHY GLOBAL ──────────────────────────────────────────────────────────────
 * `createOrpcModule` is an imported dynamic module, and a Nest imported module's factory cannot
 * see a provider declared in the importer. The interceptor must be visible to that factory, so the
 * module exports it globally — the same reason `EffectHostModule` is global.
 *
 * Registered once in the BFF because that is the only process that sees a browser mutation with
 * both the actor and the route. The table lives in the global database; no service contract is
 * involved because no service owns "what the edge did on the caller's behalf".
 */
export class PlatformAuditModule extends createGlobalModule(
    {
        controllers: [PlatformAuditController],
        providers: [
            {
                provide: PlatformAuditRepository,
                useClass: PlatformAuditRepository.live,
            },
            {
                provide: PlatformAuditService,
                useClass: PlatformAuditService.live,
            },
            {
                provide: PlatformAuditInterceptor,
                useFactory: (
                    audit: PlatformAuditServiceShape,
                    repository: PlatformAuditRepositoryShape,
                    sessions: SessionResolverShape,
                    database: { readonly db: GlobalDatabase }
                ) =>
                    new PlatformAuditInterceptor.live(
                        audit,
                        repository,
                        sessions,
                        database
                    ),
                inject: [
                    PlatformAuditService,
                    PlatformAuditRepository,
                    SessionResolver,
                    DatabasePort,
                ],
            },
        ],
        exports: [
            PlatformAuditRepository,
            PlatformAuditService,
            PlatformAuditInterceptor,
        ],
    },
    DatabasePort
) {}
