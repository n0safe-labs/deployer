import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import {
    auditExportContract,
    auditListContract,
    auditOrgFeedContract,
    auditRetentionEnforceContract,
} from '@deployer/identity-contracts'
import {
    accessDeferred,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import type { RetentionEnforcementRunRow } from '@deployer/schema/global/platform/retention'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Audit } from '../access/audit.resource'
import { AuthAuditRetentionScheduler } from '../audit-retention-scheduler.service'
import { AuditService } from '../audit.service'

function retentionRunOf(row: RetentionEnforcementRunRow) {
    return {
        id: row.id,
        scope: 'auth_audit' as const,
        trigger: row.trigger,
        status: row.status,
        cutoff: row.cutoff === null ? null : row.cutoff.toISOString(),
        eligible: row.eligible,
        deleted: row.deleted,
        blockedByHold: row.blockedByHold,
        checkpointId: row.checkpointId,
        error: row.error,
        notChecked: [...row.notChecked],
        startedAt: row.startedAt.toISOString(),
        finishedAt:
            row.finishedAt === null ? null : row.finishedAt.toISOString(),
    }
}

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

    @Implement(auditOrgFeedContract)
    orgFeed() {
        return procedure(auditOrgFeedContract)
            .use(requireAuth())
            .use(
                accessDeferred(
                    'organization membership for the target organization is verified in AuditService.orgFeed; this org-scoped feed does not require the platform audit:read capability'
                )
            )
            .effect(function* ({ input }) {
                const audit = yield* AuditService
                return yield* audit.orgFeed(input.query)
            })
    }

    @Implement(auditRetentionEnforceContract)
    retentionEnforce() {
        return procedure(auditRetentionEnforceContract)
            .use(requireAuth())
            .use(accessRequired(Audit.can('export')))
            .effect(function* ({ input }) {
                const actor = yield* CurrentActor
                const retention = yield* AuthAuditRetentionScheduler
                const run = yield* retention.enforce({
                    trigger: input.dryRun === true ? 'dry_run' : 'manual',
                    actorUserId: actor.id,
                })
                if (run === null) {
                    return yield* Effect.die(
                        new Error(
                            'The auth audit retention run could not be recorded.'
                        )
                    )
                }
                return { run: retentionRunOf(run) }
            })
    }
}
