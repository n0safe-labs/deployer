/**
 * GENERATED — the `configRepo` surface, delegated to `project`.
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
import { configRepoContract } from '@deployer/project-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ConfigRepoDelegationController {
    @Implement(configRepoContract.status)
    status() {
        return procedure(configRepoContract.status)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .status(input)
            })
    }

    @Implement(configRepoContract.plan)
    plan() {
        return procedure(configRepoContract.plan)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .plan(input)
            })
    }

    @Implement(configRepoContract.apply)
    apply() {
        return procedure(configRepoContract.apply)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .apply(input)
            })
    }

    @Implement(configRepoContract.rollback)
    rollback() {
        return procedure(configRepoContract.rollback)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .rollback(input)
            })
    }

    @Implement(configRepoContract.drift)
    drift() {
        return procedure(configRepoContract.drift)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .drift(input)
            })
    }

    @Implement(configRepoContract.history)
    history() {
        return procedure(configRepoContract.history)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .history(input)
            })
    }

    @Implement(configRepoContract.revisions)
    revisions() {
        return procedure(configRepoContract.revisions)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .revisions(input)
            })
    }

    @Implement(configRepoContract.diff)
    diff() {
        return procedure(configRepoContract.diff)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .diff(input)
            })
    }

    @Implement(configRepoContract.restore)
    restore() {
        return procedure(configRepoContract.restore)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .restore(input)
            })
    }

    @Implement(configRepoContract.managed)
    managed() {
        return procedure(configRepoContract.managed)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .managed(input)
            })
    }

    @Implement(configRepoContract.sync)
    sync() {
        return procedure(configRepoContract.sync)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', configRepoContract)
                    .sync(input)
            })
    }
}
