/**
 * GENERATED — the `user` surface, delegated to `identity`.
 *
 * Every method here is a CALL ON A TYPED CLIENT, not a relayed request: the input the
 * handler receives is the one the contract declares, and the client accepts exactly that
 * type. The BFF is a CLIENT of the service — which is what lets the orchestrators call
 * several and join the answers, and what the removed proxy middleware could not do,
 * because it relayed bytes it never parsed.
 *
 * ── WHY THERE IS NO `requireAuth()` HERE ────────────────────────────────────
 * Authorization is a property of the PROCEDURE, and the service enforces it on the leg it
 * receives (it applies `requireAuth()`, `requireMesh()` and role gates to the procedures
 * that need them). Re-applying a blanket session requirement at the BFF would BREAK the
 * procedures that are legitimately public — the health probes, the mesh endpoints, the
 * setup surface — and would put one policy in two places, where the copy that drifts is
 * the one nobody reads. The caller's credentials still travel (see `service-auth-context`),
 * so the service decides with the real session in hand.
 *
 * ── WHY THE CLIENT BINDS THE NAMESPACE CONTRACT ─────────────────────────────
 * `clients.effectFor(service, <namespaceContract>)` — not the service's combined contract. The
 * combined one puts `list`/`findById`/`create`/`update`/`delete` on two namespaces at once
 * (project and service both declare them), so its client omits those from the root type and
 * `clients.crud.list(...)` would not compile. Binding the namespace keeps every call
 * unambiguous by construction, with no aliasing rules to remember.
 *
 * ── WHY THE HANDLER YIELDS THE CLIENTS ──────────────────────────────────────
 * Every endpoint here is `procedure(contract).effect(...)`, the one handler form the
 * requirement audit understands. The registry is an Effect service (`ServiceClients`), so a
 * missing provider is a build error rather than a boot-time `undefined`.
 *
 * Regenerate with `scripts/gen-bff-delegation.py`; do not hand-edit.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { userContract } from '@deployer/identity-contracts'
import { procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class UserDelegationController {
    @Implement(userContract.list)
    list() {
        return procedure(userContract.list).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .list(input)
        })
    }

    @Implement(userContract.findById)
    findById() {
        return procedure(userContract.findById).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .findById(input)
        })
    }

    @Implement(userContract.create)
    create() {
        return procedure(userContract.create).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .create(input)
        })
    }

    @Implement(userContract.update)
    update() {
        return procedure(userContract.update).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .update(input)
        })
    }

    @Implement(userContract.delete)
    delete() {
        return procedure(userContract.delete).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .delete(input)
        })
    }

    @Implement(userContract.checkEmail)
    checkEmail() {
        return procedure(userContract.checkEmail).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .checkEmail(input)
        })
    }

    @Implement(userContract.count)
    count() {
        return procedure(userContract.count).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .count(input)
        })
    }

    @Implement(userContract.setRole)
    setRole() {
        return procedure(userContract.setRole).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .setRole(input)
        })
    }

    @Implement(userContract.setBanned)
    setBanned() {
        return procedure(userContract.setBanned).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .setBanned(input)
        })
    }

    @Implement(userContract.revokeSessions)
    revokeSessions() {
        return procedure(userContract.revokeSessions).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .revokeSessions(input)
        })
    }

    @Implement(userContract.setPassword)
    setPassword() {
        return procedure(userContract.setPassword).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .setPassword(input)
        })
    }

    @Implement(userContract.listSessions)
    listSessions() {
        return procedure(userContract.listSessions).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .listSessions(input)
        })
    }

    @Implement(userContract.revokeSession)
    revokeSession() {
        return procedure(userContract.revokeSession).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .revokeSession(input)
        })
    }

    @Implement(userContract.exportSelf)
    exportSelf() {
        return procedure(userContract.exportSelf).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .exportSelf(input)
        })
    }

    @Implement(userContract.deleteSelf)
    deleteSelf() {
        return procedure(userContract.deleteSelf).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('identity', userContract)
                .deleteSelf(input)
        })
    }
}
