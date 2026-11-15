/**
 * GENERATED — the `reachability` surface, delegated to `fleet`.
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

import { reachabilityContract } from '@deployer/fleet-contracts'
import { checkDomainGateContract } from '@deployer/fleet-contracts'
import { checkDomainReachabilityContract } from '@deployer/fleet-contracts'
import { checkReachabilityContract } from '@deployer/fleet-contracts'
import { getIngressContract } from '@deployer/fleet-contracts'
import { getNodeNetworkConfigContract } from '@deployer/fleet-contracts'
import { getPublicAccessPointContract } from '@deployer/fleet-contracts'
import { getPublicIpContract } from '@deployer/fleet-contracts'
import { getReachabilityConfigContract } from '@deployer/fleet-contracts'
import { listNodeNetworkConfigsContract } from '@deployer/fleet-contracts'
import { revokeMeshMemberContract } from '@deployer/fleet-contracts'
import { teardownPublicEdgeContract } from '@deployer/fleet-contracts'
import { updateIngressContract } from '@deployer/fleet-contracts'
import { updateNodeNetworkConfigContract } from '@deployer/fleet-contracts'
import { updateReachabilityConfigContract } from '@deployer/fleet-contracts'
import { watchPublicAccessPointContract } from '@deployer/fleet-contracts'
import { procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ReachabilityDelegationController {
    @Implement(checkReachabilityContract)
    check() {
        return procedure(checkReachabilityContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .check(input)
        })
    }

    @Implement(getReachabilityConfigContract)
    getConfig() {
        return procedure(getReachabilityConfigContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .getConfig(input)
        })
    }

    @Implement(updateReachabilityConfigContract)
    updateConfig() {
        return procedure(updateReachabilityConfigContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .updateConfig(input)
        })
    }

    @Implement(checkDomainReachabilityContract)
    checkDomain() {
        return procedure(checkDomainReachabilityContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .checkDomain(input)
        })
    }

    @Implement(getPublicIpContract)
    getPublicIp() {
        return procedure(getPublicIpContract).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .getPublicIp(input)
        })
    }

    @Implement(getNodeNetworkConfigContract)
    getNodeNetworkConfig() {
        return procedure(getNodeNetworkConfigContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .getNodeNetworkConfig(input)
        })
    }

    @Implement(updateNodeNetworkConfigContract)
    updateNodeNetworkConfig() {
        return procedure(updateNodeNetworkConfigContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .updateNodeNetworkConfig(input)
        })
    }

    @Implement(listNodeNetworkConfigsContract)
    listNodeNetworkConfigs() {
        return procedure(listNodeNetworkConfigsContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .listNodeNetworkConfigs(input)
        })
    }

    @Implement(checkDomainGateContract)
    checkDomainGate() {
        return procedure(checkDomainGateContract).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .checkDomainGate(input)
        })
    }

    @Implement(getPublicAccessPointContract)
    getPublicAccessPoint() {
        return procedure(getPublicAccessPointContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .getPublicAccessPoint(input)
        })
    }

    @Implement(watchPublicAccessPointContract)
    watchPublicAccessPoint() {
        return procedure(watchPublicAccessPointContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .watchPublicAccessPoint(input)
        })
    }

    @Implement(getIngressContract)
    getIngress() {
        return procedure(getIngressContract).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .getIngress(input)
        })
    }

    @Implement(updateIngressContract)
    updateIngress() {
        return procedure(updateIngressContract).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .updateIngress(input)
        })
    }

    @Implement(teardownPublicEdgeContract)
    teardownPublicEdge() {
        return procedure(teardownPublicEdgeContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .teardownPublicEdge(input)
        })
    }

    @Implement(revokeMeshMemberContract)
    revokeMeshMember() {
        return procedure(revokeMeshMemberContract).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('fleet', reachabilityContract)
                .revokeMeshMember(input)
        })
    }
}
