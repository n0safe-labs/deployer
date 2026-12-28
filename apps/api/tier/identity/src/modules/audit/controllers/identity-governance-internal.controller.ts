import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityGovernanceInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AuditRetentionRepository } from '../audit-retention/audit-retention.repository'

/**
 * Identity owns `auth_audit_events` and the `auth_audit` governance scope; the
 * platform is the sole physical writer of platform-owned tables, and identity
 * reaches them only through contracts (`PlatformControlStore`, a remote
 * orchestrator contract for split identity). The contract is peer-only and
 * exposes governance facts only, never secrets.
 */
const DELEGATED_REASON =
    'identity owns auth_audit_events and the auth_audit governance scope; platform physical tables are reached only through contracts (PlatformControlStore, a remote orchestrator contract for split identity); the contract is peer-only and exposes governance facts only, never secrets'

/**
 * The peer-only auth-audit governance surface (retention policy, legal holds
 * and enforcement-run ledger).
 *
 * ── WHY THESE HANDLERS ARE NOT IN `auditContract` ───────────────────────────
 * Every call needs a signed system-actor claim addressed to identity; these are
 * service-to-service governance operations, not a public audit surface.
 *
 * ── NO INJECTION ───────────────────────────────────────────────────────────
 * `.effect()` resolves `AuditRetentionRepository` from `effect/context`, which
 * the audit module declares as a provider.
 */
@Controller()
export class IdentityGovernanceInternalController {
    @Implement(identityGovernanceInternalContract.getRetentionPolicy)
    getRetentionPolicy() {
        return procedure(identityGovernanceInternalContract.getRetentionPolicy)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const retention = yield* AuditRetentionRepository
                return yield* retention.policy()
            })
    }

    @Implement(identityGovernanceInternalContract.listActiveLegalHolds)
    listActiveLegalHolds() {
        return procedure(
            identityGovernanceInternalContract.listActiveLegalHolds
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const retention = yield* AuditRetentionRepository
                return { holds: yield* retention.activeAuthAuditHolds() }
            })
    }

    @Implement(identityGovernanceInternalContract.createAuthAuditLegalHold)
    createAuthAuditLegalHold() {
        return procedure(
            identityGovernanceInternalContract.createAuthAuditLegalHold
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const retention = yield* AuditRetentionRepository
                return yield* retention.createAuthAuditHold(input)
            })
    }

    @Implement(identityGovernanceInternalContract.releaseAuthAuditLegalHold)
    releaseAuthAuditLegalHold() {
        return procedure(
            identityGovernanceInternalContract.releaseAuthAuditLegalHold
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const retention = yield* AuditRetentionRepository
                const hold = yield* retention.releaseAuthAuditHold({
                    id: input.id,
                    releasedBy: input.releasedBy,
                    releasedAt: new Date(input.releasedAt),
                })
                return { hold }
            })
    }

    @Implement(identityGovernanceInternalContract.recordRetentionRun)
    recordRetentionRun() {
        return procedure(identityGovernanceInternalContract.recordRetentionRun)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const retention = yield* AuditRetentionRepository
                const run = yield* retention.recordRun({
                    trigger: input.trigger,
                    status: input.status,
                    cutoff: input.cutoff,
                    eligible: input.eligible,
                    deleted: input.deleted,
                    blockedByHold: input.blockedByHold,
                    error: input.error,
                    startedAt: input.startedAt,
                    finishedAt: input.finishedAt,
                })
                return { ...run, scope: 'auth_audit' as const }
            })
    }
}
