import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, Result } from 'effect'

import { bffContract } from '@deployer/bff-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAudit } from '../platform-audit.access'
import { platformAuditActor } from '../platform-audit.actor'
import { PlatformAuditEnforcementFailedError } from '../platform-audit.enforcement-failed.error'
import { PlatformAuditRetentionEnforcement } from '../services/platform-audit-retention-enforcement.service'
import { PlatformAuditService } from '../services/platform-audit.service'

const contract = bffContract.audit

const ADMIN_ROLES = ['superAdmin', 'admin'] as const

/** Resolve the caller's organization memberships; failure fails closed with no org scope. */
const loadOrganizationIds = Effect.gen(function* () {
    const identity = yield* IdentityReadsPort
    const memberships = yield* Effect.result(
        identity.effect.organization.list()
    )
    return Result.isSuccess(memberships)
        ? memberships.success.data.map((row) => row.id)
        : []
})

/**
 * The platform audit screen's reads and its one destructive operation.
 *
 * Reading needs `audit:read`, the same capability the access audit uses. The capability is
 * declared here rather than in a service because the rows are the BFF's own; the authz gate
 * evaluates it against the role catalogue snapshot, so a custom role resolves without a second
 * database read.
 *
 * A prune deletes history, so it needs BOTH the platform-administration role and the audit
 * capability. Retention status is a read: an auditor may inspect the window without being able
 * to shorten it. `audit:read` is the existing resource; the role gate is the stricter half.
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

    @Implement(contract.retention)
    retention() {
        return procedure(contract.retention)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* () {
                const audit = yield* PlatformAuditService
                return yield* audit.retention()
            })
    }

    @Implement(contract.prune)
    prune() {
        return procedure(contract.prune)
            .use(requireAuth())
            .use(requirePlatformRole(['superAdmin', 'admin']))
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ input }) {
                const audit = yield* PlatformAuditService
                return yield* audit.prune(input)
            })
    }

    @Implement(contract.retentionUpdate)
    updateRetention() {
        return (
            procedure(contract.retentionUpdate)
                .use(requireAuth())
                .use(requirePlatformRole([...ADMIN_ROLES]))
                // `audit:export` is the privileged audit capability; there is no
                // `audit:manage`, and a new permission string would need a catalog
                // change this module does not own.
                .use(accessRequired(PlatformAudit.can('export')))
                .effect(function* ({ context, input }) {
                    const audit = yield* PlatformAuditService
                    return yield* audit.updateRetention(
                        input,
                        platformAuditActor(context.auth.requireAuth().user)
                    )
                })
        )
    }

    @Implement(contract.retentionEnforce)
    enforceRetention() {
        return procedure(contract.retentionEnforce)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const enforcement = yield* PlatformAuditRetentionEnforcement
                const run = yield* enforcement.enforce({
                    trigger: 'manual',
                    actor: platformAuditActor(context.auth.requireAuth().user),
                    ...(input.scope === undefined
                        ? {}
                        : { scope: input.scope }),
                    dryRun: input.dryRun,
                })
                // Manual enforcement takes the blocking lock, so a null here
                // means the guard above changed; refusing beats a null body.
                if (run === null) {
                    return yield* new PlatformAuditEnforcementFailedError({
                        runId: null,
                        reason: 'The retention enforcement lock was not acquired.',
                    })
                }
                return run
            })
    }

    @Implement(contract.retentionEnforceAll)
    enforceAllRetention() {
        return procedure(contract.retentionEnforceAll)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const enforcement = yield* PlatformAuditRetentionEnforcement
                return yield* enforcement.enforceAll({
                    trigger: 'manual',
                    actor: platformAuditActor(context.auth.requireAuth().user),
                    dryRun: input.dryRun,
                })
            })
    }

    @Implement(contract.retentionPolicies)
    retentionPolicies() {
        return procedure(contract.retentionPolicies)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* () {
                const audit = yield* PlatformAuditService
                const page = yield* audit.retentionPolicies()
                return { items: [...page.items] }
            })
    }

    @Implement(contract.holds)
    holds() {
        return procedure(contract.holds)
            .use(requireAuth())
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const audit = yield* PlatformAuditService
                return yield* audit.holds(
                    input.query ?? {},
                    platformAuditActor(context.auth.requireAuth().user, {
                        organizationIds,
                    })
                )
            })
    }

    @Implement(contract.holdCreate)
    createHold() {
        return procedure(contract.holdCreate)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const audit = yield* PlatformAuditService
                return yield* audit.createHold(
                    input,
                    platformAuditActor(context.auth.requireAuth().user, {
                        organizationIds,
                    })
                )
            })
    }

    @Implement(contract.holdApprove)
    approveHold() {
        return procedure(contract.holdApprove)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const audit = yield* PlatformAuditService
                const body = input.body ?? {}
                return yield* audit.approveHold(
                    {
                        id: input.params.id,
                        ...(body.reason === undefined
                            ? {}
                            : { reason: body.reason }),
                    },
                    platformAuditActor(context.auth.requireAuth().user, {
                        organizationIds,
                    })
                )
            })
    }

    @Implement(contract.holdReject)
    rejectHold() {
        return procedure(contract.holdReject)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const audit = yield* PlatformAuditService
                return yield* audit.rejectHold(
                    { id: input.params.id, reason: input.body.reason },
                    platformAuditActor(context.auth.requireAuth().user, {
                        organizationIds,
                    })
                )
            })
    }

    @Implement(contract.holdRelease)
    releaseHold() {
        return procedure(contract.holdRelease)
            .use(requireAuth())
            .use(requirePlatformRole([...ADMIN_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const audit = yield* PlatformAuditService
                return yield* audit.releaseHold(
                    { id: input.params.id, reason: input.body.reason },
                    platformAuditActor(context.auth.requireAuth().user, {
                        organizationIds,
                    })
                )
            })
    }
}
