import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AuditService } from '../audit.service'
import { AuditRetentionRepository } from '../audit-retention/audit-retention.repository'

/**
 * Identity owns `auth_audit_events` and the `auth_audit` audit-hold scope; the BFF
 * verified its caller and asks identity to append the exact incident row or
 * create/release an auth-audit legal hold. Delegated, never public.
 */
const DELEGATED_REASON =
    'identity owns auth_audit_events and the auth_audit legal-hold scope; the BFF verified its caller and presents the exact incident audit row or auth-audit hold mutation, and identity applies it once under its local audit locks'

/**
 * The peer write surface of the audit trail and auth-audit legal holds.
 *
 * ── WHY THESE HANDLERS ARE NOT IN `auditContract` ───────────────────────────
 * They need a signed system-actor claim and either write a row exactly as
 * supplied or mutate the identity-serialized `auth_audit` hold scope; the public
 * audit surface is read-only.
 *
 * ── NO INJECTION ───────────────────────────────────────────────────────────
 * `.effect()` resolves `AuditService` / `AuditRetentionRepository` from
 * `effect/context`, which the module declares.
 */
@Controller()
export class IdentityAuditInternalController {
    @Implement(identityInternalContract.appendAuditEvent)
    appendAuditEvent() {
        return procedure(identityInternalContract.appendAuditEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const audit = yield* AuditService
                return yield* audit.appendExact(input)
            })
    }

    @Implement(identityInternalContract.createAuthAuditLegalHold)
    createAuthAuditLegalHold() {
        return procedure(identityInternalContract.createAuthAuditLegalHold)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const retention = yield* AuditRetentionRepository
                return yield* retention.createAuthAuditHold(input)
            })
    }

    @Implement(identityInternalContract.releaseAuthAuditLegalHold)
    releaseAuthAuditLegalHold() {
        return procedure(identityInternalContract.releaseAuthAuditLegalHold)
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
}
