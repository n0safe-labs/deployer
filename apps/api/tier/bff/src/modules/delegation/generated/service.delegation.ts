/**
 * GENERATED — the `service` surface, delegated to `project`.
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
import { serviceContract } from '@deployer/project-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ServiceDelegationController {
    @Implement(serviceContract.crud.list)
    crud_list() {
        return procedure(serviceContract.crud.list)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .crud.list(input)
            })
    }

    @Implement(serviceContract.crud.findById)
    crud_findById() {
        return procedure(serviceContract.crud.findById)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .crud.findById(input)
            })
    }

    @Implement(serviceContract.crud.create)
    crud_create() {
        return procedure(serviceContract.crud.create)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .crud.create(input)
            })
    }

    @Implement(serviceContract.crud.update)
    crud_update() {
        return procedure(serviceContract.crud.update)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .crud.update(input)
            })
    }

    @Implement(serviceContract.crud.delete)
    crud_delete() {
        return procedure(serviceContract.crud.delete)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .crud.delete(input)
            })
    }

    @Implement(serviceContract.crud.children)
    crud_children() {
        return procedure(serviceContract.crud.children)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .crud.children(input)
            })
    }

    @Implement(serviceContract.crud.subtree)
    crud_subtree() {
        return procedure(serviceContract.crud.subtree)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .crud.subtree(input)
            })
    }

    @Implement(serviceContract.lifecycle.toggleActive)
    lifecycle_toggleActive() {
        return procedure(serviceContract.lifecycle.toggleActive)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .lifecycle.toggleActive(input)
            })
    }

    @Implement(serviceContract.lifecycle.deletionImpact)
    lifecycle_deletionImpact() {
        return procedure(serviceContract.lifecycle.deletionImpact)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .lifecycle.deletionImpact(input)
            })
    }

    @Implement(serviceContract.dependencies.list)
    dependencies_list() {
        return procedure(serviceContract.dependencies.list)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .dependencies.list(input)
            })
    }

    @Implement(serviceContract.dependencies.graph)
    dependencies_graph() {
        return procedure(serviceContract.dependencies.graph)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .dependencies.graph(input)
            })
    }

    @Implement(serviceContract.dependencies.add)
    dependencies_add() {
        return procedure(serviceContract.dependencies.add)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .dependencies.add(input)
            })
    }

    @Implement(serviceContract.dependencies.update)
    dependencies_update() {
        return procedure(serviceContract.dependencies.update)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .dependencies.update(input)
            })
    }

    @Implement(serviceContract.dependencies.remove)
    dependencies_remove() {
        return procedure(serviceContract.dependencies.remove)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .dependencies.remove(input)
            })
    }

    @Implement(serviceContract.streams.query)
    streams_query() {
        return procedure(serviceContract.streams.query)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .streams.query(input)
            })
    }

    @Implement(serviceContract.network.get)
    network_get() {
        return procedure(serviceContract.network.get)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .network.get(input)
            })
    }

    @Implement(serviceContract.network.update)
    network_update() {
        return procedure(serviceContract.network.update)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .network.update(input)
            })
    }

    @Implement(serviceContract.network.provisionRecord)
    network_provisionRecord() {
        return procedure(serviceContract.network.provisionRecord)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .network.provisionRecord(input)
            })
    }

    @Implement(serviceContract.deployHook.status)
    deployHook_status() {
        return procedure(serviceContract.deployHook.status)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .deployHook.status(input)
            })
    }

    @Implement(serviceContract.deployHook.create)
    deployHook_create() {
        return procedure(serviceContract.deployHook.create)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .deployHook.create(input)
            })
    }

    @Implement(serviceContract.deployHook.revoke)
    deployHook_revoke() {
        return procedure(serviceContract.deployHook.revoke)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', serviceContract)
                    .deployHook.revoke(input)
            })
    }
}
