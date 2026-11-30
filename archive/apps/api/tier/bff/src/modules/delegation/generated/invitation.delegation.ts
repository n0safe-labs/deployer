/**
 * GENERATED — the `invitation` surface, delegated to `identity`.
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

import { invitationContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class InvitationDelegationController {
    @Implement(invitationContract.create)
    create() {
        return procedure(invitationContract.create)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', invitationContract)
                    .create(input)
            })
    }

    @Implement(invitationContract.list)
    list() {
        return procedure(invitationContract.list)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', invitationContract)
                    .list(input)
            })
    }

    @Implement(invitationContract.revoke)
    revoke() {
        return procedure(invitationContract.revoke)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', invitationContract)
                    .revoke(input)
            })
    }

    @Implement(invitationContract.preview)
    preview() {
        return procedure(invitationContract.preview)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', invitationContract)
                    .preview(input)
            })
    }

    @Implement(invitationContract.accept)
    accept() {
        return procedure(invitationContract.accept)
            .use(
                accessDelegated(
                    'identity decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('identity', invitationContract)
                    .accept(input)
            })
    }
}
