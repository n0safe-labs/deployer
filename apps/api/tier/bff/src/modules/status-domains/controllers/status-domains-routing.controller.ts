import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { statusDomainsRoutingContract } from '@deployer/bff-contracts/modules/status-domains/routing'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { StatusDomainsService } from '../services/status-domains.service'

const contract = statusDomainsRoutingContract

const DELEGATED =
    'the BFF owns the status_domain rows, route bindings and certificate versions; every procedure requires an authenticated session, proves the root group is in the caller’s project tree, scopes the domain rows to the current organization, and never trusts a caller organization id'

/**
 * Status-page custom-domain routing/TLS-lane publication, renewal and rollback.
 * Every procedure declares exactly one access middleware (`accessDelegated`)
 * after `requireAuth`; tenant/root ownership is proved server-side.
 */
@Controller()
export class StatusDomainsRoutingController {
    @Implement(contract.routeBinding)
    routeBinding() {
        return procedure(contract.routeBinding)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const domains = yield* StatusDomainsService
                return yield* domains.routeBinding({
                    rootId: input.query.rootId,
                    domainId: input.params.domainId,
                })
            })
    }

    @Implement(contract.publishRoute)
    publishRoute() {
        return procedure(contract.publishRoute)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.publishRoute(
                    {
                        rootId: input.body.rootId,
                        domainId: input.params.domainId,
                    },
                    { userId: user.id, label: auditActor.label }
                )
            })
    }

    @Implement(contract.renewCertificate)
    renewCertificate() {
        return procedure(contract.renewCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.renewCertificate(
                    {
                        rootId: input.body.rootId,
                        domainId: input.params.domainId,
                    },
                    { userId: user.id, label: auditActor.label }
                )
            })
    }

    @Implement(contract.rollbackCertificate)
    rollbackCertificate() {
        return procedure(contract.rollbackCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.rollbackCertificate(
                    {
                        rootId: input.body.rootId,
                        domainId: input.params.domainId,
                        ...(input.body.toVersionId === undefined
                            ? {}
                            : { toVersionId: input.body.toVersionId }),
                    },
                    { userId: user.id, label: auditActor.label }
                )
            })
    }
}
