import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, Result } from 'effect'

import { auditStreamContract } from '@deployer/bff-contracts/modules/audit-stream/audit-stream'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAudit } from '../../platform-audit/platform-audit.access'
import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { AuditSiemService } from '../services/audit-stream.service'

const contract = auditStreamContract

/** Reads follow platform audit read capability; operators/viewers may inspect. */
export const AUDIT_STREAM_READ_ROLES = [
    'superAdmin',
    'admin',
    'operator',
    'viewer',
] as const
/** All mutations, connection tests and credential rotation stay admin-level. */
export const AUDIT_STREAM_WRITE_ROLES = ['superAdmin', 'admin'] as const

/** Resolve memberships from the authenticated identity; failure fails closed. */
const loadOrganizationIds = Effect.gen(function* () {
    const identity = yield* IdentityReadsPort
    const memberships = yield* Effect.result(
        identity.effect.organization.list()
    )
    return Result.isSuccess(memberships)
        ? memberships.success.data.map((row) => row.id)
        : []
})

type AuthContext = {
    readonly auth: {
        requireAuth(): {
            readonly user: {
                readonly id: string
                readonly role?: string | null
                readonly name?: string | null
                readonly email?: string | null
            }
        }
    }
}

function actorFor(context: AuthContext, organizationIds: readonly string[]) {
    return platformAuditActor(context.auth.requireAuth().user, {
        organizationIds,
    })
}

/**
 * Audit SIEM streaming (`/audit-stream/*`).
 *
 * Every procedure declares exactly one access middleware: `accessRequired`
 * (`PlatformAudit.can('read')` on reads, `PlatformAudit.can('export')` on
 * writes/tests/rotation) after `requireAuth()` and the platform role ceiling.
 * Organization memberships come from the identity session, never from a caller
 * header; the service separately enforces the platform-superAdmin vs
 * org-member ceiling and hides cross-tenant sink ids as 404.
 */
@Controller()
export class AuditStreamController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_READ_ROLES]))
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.list(
                    input.query ?? {},
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_READ_ROLES]))
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.get(
                    input.params.id,
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_WRITE_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.create(
                    input,
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_WRITE_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.update(
                    input.params.id,
                    input.body,
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.enable)
    enable() {
        return procedure(contract.enable)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_WRITE_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.enable(
                    input.params.id,
                    input.body.rowVersion,
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.disable)
    disable() {
        return procedure(contract.disable)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_WRITE_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.disable(
                    input.params.id,
                    input.body.rowVersion,
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.delete)
    delete() {
        return procedure(contract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_WRITE_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.remove(
                    input.params.id,
                    input.query.rowVersion,
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.test)
    test() {
        return procedure(contract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_WRITE_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.test(
                    input.params.id,
                    input.body ?? {},
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.rotateCredential)
    rotateCredential() {
        return procedure(contract.rotateCredential)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_WRITE_ROLES]))
            .use(accessRequired(PlatformAudit.can('export')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.rotateCredential(
                    input.params.id,
                    input.body ?? {},
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_READ_ROLES]))
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.status(
                    input.params.id,
                    actorFor(context, organizationIds)
                )
            })
    }

    @Implement(contract.deliveries)
    deliveries() {
        return procedure(contract.deliveries)
            .use(requireAuth())
            .use(requirePlatformRole([...AUDIT_STREAM_READ_ROLES]))
            .use(accessRequired(PlatformAudit.can('read')))
            .effect(function* ({ context, input }) {
                const organizationIds = yield* loadOrganizationIds
                const service = yield* AuditSiemService
                return yield* service.deliveries(
                    input.params.id,
                    input.query,
                    actorFor(context, organizationIds)
                )
            })
    }
}
