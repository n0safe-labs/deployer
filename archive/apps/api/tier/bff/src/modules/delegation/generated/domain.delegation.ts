/**
 * GENERATED — the `domain` surface, delegated to `project`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE, AND WHAT IS DECLARED INSTEAD ──────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * `accessDelegated(reason)` says exactly that to the boot audit: the decision belongs to
 * `project`, and this route is listed in the audit's delegated surface rather than in the
 * public one. It is a declaration, not an omission — an empty chain would make the BFF
 * unenforceable, which is what `AUTHZ-012` exists to remove.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).use(accessDelegated(…)).effect(...)`, the one
 * handler form the requirement audit understands. The registry is an Effect service
 * (`ServiceClients`), so a missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { domainContract } from '@deployer/project-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class DomainDelegationController {
    @Implement(domainContract.listProjectDomains)
    listProjectDomains() {
        return procedure(domainContract.listProjectDomains)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .listProjectDomains(input)
            })
    }

    @Implement(domainContract.getAvailableDomains)
    getAvailableDomains() {
        return procedure(domainContract.getAvailableDomains)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .getAvailableDomains(input)
            })
    }

    @Implement(domainContract.getAvailableDomainsForService)
    getAvailableDomainsForService() {
        return procedure(domainContract.getAvailableDomainsForService)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .getAvailableDomainsForService(input)
            })
    }

    @Implement(domainContract.addProjectDomain)
    addProjectDomain() {
        return procedure(domainContract.addProjectDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .addProjectDomain(input)
            })
    }

    @Implement(domainContract.updateProjectDomain)
    updateProjectDomain() {
        return procedure(domainContract.updateProjectDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .updateProjectDomain(input)
            })
    }

    @Implement(domainContract.removeProjectDomain)
    removeProjectDomain() {
        return procedure(domainContract.removeProjectDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .removeProjectDomain(input)
            })
    }

    @Implement(domainContract.verifyProjectDomain)
    verifyProjectDomain() {
        return procedure(domainContract.verifyProjectDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .verifyProjectDomain(input)
            })
    }

    @Implement(domainContract.checkSubdomainAvailability)
    checkSubdomainAvailability() {
        return procedure(domainContract.checkSubdomainAvailability)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .checkSubdomainAvailability(input)
            })
    }

    @Implement(domainContract.listServiceDomains)
    listServiceDomains() {
        return procedure(domainContract.listServiceDomains)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .listServiceDomains(input)
            })
    }

    @Implement(domainContract.addServiceDomain)
    addServiceDomain() {
        return procedure(domainContract.addServiceDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .addServiceDomain(input)
            })
    }

    @Implement(domainContract.updateServiceDomain)
    updateServiceDomain() {
        return procedure(domainContract.updateServiceDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .updateServiceDomain(input)
            })
    }

    @Implement(domainContract.setPrimaryServiceDomain)
    setPrimaryServiceDomain() {
        return procedure(domainContract.setPrimaryServiceDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .setPrimaryServiceDomain(input)
            })
    }

    @Implement(domainContract.removeServiceDomain)
    removeServiceDomain() {
        return procedure(domainContract.removeServiceDomain)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', domainContract)
                    .removeServiceDomain(input)
            })
    }
}
