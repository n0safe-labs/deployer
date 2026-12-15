import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { SecretRotationController } from './controllers/secret-rotation.controller'
import { SecretRotationClientsPort } from './secret-rotation.clients.port'
import { SecretRotationService } from './services/secret-rotation.service'

/**
 * Secret rotation — `/security/secret-rotation`.
 *
 * The runtime owns the policies, the leader lease, the run ledger, the sealed
 * one-time credential and the reveal gate's engine rules; this module forwards
 * the caller, asks identity for a critical step-up before a reveal, and records
 * named platform-audit events with no credential or raw target reference.
 */
export class SecretRotationModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [SecretRotationController],
        providers: [
            {
                provide: SecretRotationClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: SecretRotationService,
                useClass: SecretRotationService.live,
            },
        ],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService,
    SecretRotationClientsPort,
    SecretRotationService
) {}
