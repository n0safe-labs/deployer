import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@/core/modules/auth/orpc/middlewares'

import { PlatformAudit } from '../platform-audit.access'
import { PlatformAuditService } from '../services/platform-audit.service'

const contract = bffContract.audit

/**
 * The platform audit screen's reads: one page of events and a chain verification.
 *
 * Reading needs `audit:read`, the same capability the access audit uses. The capability is
 * declared here rather than in a service because the rows are the BFF's own; the authz gate
 * evaluates it against the role catalogue snapshot, so a custom role resolves without a second
 * database read.
 */
@Controller()
export class PlatformAuditController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const audit = yield* PlatformAuditService
                return yield* audit.list(input.query)
            })
    }

    @Implement(contract.verify)
    verify() {
        return procedure(contract.verify)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const audit = yield* PlatformAuditService
                return yield* audit.verify(input.query)
            })
    }

    @Implement(contract.export)
    export() {
        return procedure(contract.export)
            .use(requireAuth())
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const audit = yield* PlatformAuditService
                return yield* audit.export(input.query)
            })
    }
}
