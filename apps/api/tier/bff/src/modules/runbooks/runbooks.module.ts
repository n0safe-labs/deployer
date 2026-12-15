import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { RunbooksController } from './controllers/runbooks.controller'
import { RunbooksClientsPort } from './runbooks.clients.port'
import { RunbooksService } from './services/runbooks.service'

/**
 * Runbooks — executable remediation, approvals and run history, forwarded to the runtime.
 *
 * The runtime owns every rule; this module binds the single service-client registry
 * and imports the audit log so every mutation records a named, secret-free event.
 */
export class RunbooksModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [RunbooksController],
        providers: [
            {
                provide: RunbooksClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: RunbooksService, useClass: RunbooksService.live },
        ],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService,
    RunbooksClientsPort,
    RunbooksService
) {}
