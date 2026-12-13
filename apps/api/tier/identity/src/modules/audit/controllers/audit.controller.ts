import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    auditExportContract,
    auditListContract,
} from '@deployer/identity-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Audit } from '../access/audit.resource'
import { AuditService } from '../audit/audit.service'

/**
 * The auth audit log's read surface (`AUTH-029`).
 *
 * `audit:read` / `audit:export` are checked in the service against the actor's role; the transport only resolves the
 * session.
 */
@Controller()
export class AuditController {
    @Implement(auditListContract)
    list() {
        return procedure(auditListContract)
            .use(requireAuth())
            .use(accessRequired(Audit.can('read')))
            .effect(function* ({ input }) {
                const audit = yield* AuditService
                return yield* audit.list(input.query)
            })
    }

    @Implement(auditExportContract)
    export() {
        return procedure(auditExportContract)
            .use(requireAuth())
            .use(accessRequired(Audit.can('export')))
            .effect(function* ({ input }) {
                const audit = yield* AuditService
                return yield* audit.export(input.query)
            })
    }
}
