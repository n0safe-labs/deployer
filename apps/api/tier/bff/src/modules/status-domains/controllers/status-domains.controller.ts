import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { statusDomainsContract } from '@deployer/bff-contracts/modules/status-domains/status-domains'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { StatusDomainsService } from '../services/status-domains.service'

const contract = statusDomainsContract

const DELEGATED =
    'the BFF owns the status_domain rows and the platform audit trail; every procedure requires an authenticated session, proves the root group is in the caller’s project tree, scopes the status page and domain rows to the current organization, and never trusts a caller organization id'

/**
 * Status-page custom domains, DNS ownership verification and TLS certificate
 * metadata. Every procedure declares exactly one access middleware
 * (`accessDelegated`) after `requireAuth`; the service enforces root/page/tenant
 * ownership from the authenticated session and records explicit quiet audit
 * rows for add, verify, remove, certificate request and manual install.
 * No procedure accepts or returns a private key or PEM body (manual install
 * accepts a public chain as input only and stores metadata only).
 */
@Controller()
export class StatusDomainsController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const domains = yield* StatusDomainsService
                return yield* domains.list(input.rootId)
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const domains = yield* StatusDomainsService
                return yield* domains.get({
                    rootId: input.query.rootId,
                    domainId: input.params.domainId,
                })
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const domains = yield* StatusDomainsService
                return yield* domains.status({
                    rootId: input.query.rootId,
                    domainId: input.params.domainId,
                })
            })
    }

    @Implement(contract.add)
    add() {
        return procedure(contract.add)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.add(input, {
                    userId: user.id,
                    label: auditActor.label,
                })
            })
    }

    @Implement(contract.remove)
    remove() {
        return procedure(contract.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.remove(
                    {
                        rootId: input.query.rootId,
                        domainId: input.params.domainId,
                    },
                    { userId: user.id, label: auditActor.label }
                )
            })
    }

    @Implement(contract.verify)
    verify() {
        return procedure(contract.verify)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.verify(
                    {
                        rootId: input.body.rootId,
                        domainId: input.params.domainId,
                    },
                    { userId: user.id, label: auditActor.label }
                )
            })
    }

    @Implement(contract.requestCertificate)
    requestCertificate() {
        return procedure(contract.requestCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.requestCertificate(
                    {
                        rootId: input.body.rootId,
                        domainId: input.params.domainId,
                    },
                    { userId: user.id, label: auditActor.label }
                )
            })
    }

    @Implement(contract.installCertificate)
    installCertificate() {
        return procedure(contract.installCertificate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const domains = yield* StatusDomainsService
                const user = context.auth.requireAuth().user
                const auditActor = platformAuditActor(user)
                return yield* domains.installCertificate(
                    {
                        rootId: input.body.rootId,
                        domainId: input.params.domainId,
                        certificatePem: input.body.certificatePem,
                    },
                    { userId: user.id, label: auditActor.label }
                )
            })
    }

    @Implement(contract.history)
    history() {
        return procedure(contract.history)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const domains = yield* StatusDomainsService
                return yield* domains.history({
                    rootId: input.query.rootId,
                    domainId: input.params.domainId,
                    limit: input.query.limit,
                })
            })
    }
}
