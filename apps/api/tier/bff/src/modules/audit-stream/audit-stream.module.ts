import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { AuditSiemEventSourceImpl } from './audit-stream.event-source'
import {
    AuditSiemEventSource,
    AuditSiemRepository,
    AuditSiemTransport,
} from './audit-stream.port'
import { AuditSiemRepositoryImpl } from './audit-stream.repository'
import { NodeAuditSiemTransportImpl } from './audit-stream.transport'
import { AuditStreamController } from './controllers/audit-stream.controller'
import { AuditSiemService } from './services/audit-stream.service'
import { AuditSiemWorker } from './services/audit-stream.worker'

/**
 * Audit SIEM streaming/sinks (H10 feature 1).
 *
 * Registers sink/checkpoint/delivery persistence over the global database, the
 * explicit internal audit event reader, the live HTTP/syslog transport and the
 * leased background delivery worker. PlatformAuditModule supplies the quiet
 * audit writer for sink config/change/test/rotate rows. The module never edits
 * the platform audit or identity audit tables; auth audit is read-only through
 * its explicit source projection.
 */
export class AuditStreamModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [AuditStreamController],
        providers: [
            {
                provide: AuditSiemRepository,
                useClass: AuditSiemRepositoryImpl,
            },
            {
                provide: AuditSiemEventSource,
                useClass: AuditSiemEventSourceImpl,
            },
            {
                provide: AuditSiemTransport,
                useClass: NodeAuditSiemTransportImpl,
            },
            {
                provide: AuditSiemService,
                useClass: AuditSiemService.live,
            },
            {
                provide: AuditSiemWorker,
                useClass: AuditSiemWorker.live,
            },
            serviceLifecycle(AuditSiemWorker),
        ],
        exports: [
            AuditSiemRepository,
            AuditSiemEventSource,
            AuditSiemTransport,
            AuditSiemService,
            AuditSiemWorker,
        ],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService
) {}
