/**
 * GENERATED — the `providers` surface, delegated to `fleet`.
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
 * `fleet`, and this route is listed in the audit's delegated surface rather than in the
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

import { providersContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ProvidersDelegationController {
    @Implement(providersContract.code.github.list)
    code_github_list() {
        return procedure(providersContract.code.github.list)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.list(input)
            })
    }

    @Implement(providersContract.code.github.create)
    code_github_create() {
        return procedure(providersContract.code.github.create)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.create(input)
            })
    }

    @Implement(providersContract.code.github.update)
    code_github_update() {
        return procedure(providersContract.code.github.update)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.update(input)
            })
    }

    @Implement(providersContract.code.github.delete)
    code_github_delete() {
        return procedure(providersContract.code.github.delete)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.delete(input)
            })
    }

    @Implement(providersContract.code.github.oauthInit)
    code_github_oauthInit() {
        return procedure(providersContract.code.github.oauthInit)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.oauthInit(input)
            })
    }

    @Implement(providersContract.code.github.oauthCallback)
    code_github_oauthCallback() {
        return procedure(providersContract.code.github.oauthCallback)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.oauthCallback(input)
            })
    }

    @Implement(providersContract.code.github.listRepos)
    code_github_listRepos() {
        return procedure(providersContract.code.github.listRepos)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.listRepos(input)
            })
    }

    @Implement(providersContract.code.github.listBranches)
    code_github_listBranches() {
        return procedure(providersContract.code.github.listBranches)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.listBranches(input)
            })
    }

    @Implement(providersContract.code.github.detectRunner)
    code_github_detectRunner() {
        return procedure(providersContract.code.github.detectRunner)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.detectRunner(input)
            })
    }

    @Implement(providersContract.code.github.installCallback)
    code_github_installCallback() {
        return procedure(providersContract.code.github.installCallback)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.installCallback(input)
            })
    }

    @Implement(providersContract.code.github.selfCheck)
    code_github_selfCheck() {
        return procedure(providersContract.code.github.selfCheck)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.selfCheck(input)
            })
    }

    @Implement(providersContract.code.github.manifestInit)
    code_github_manifestInit() {
        return procedure(providersContract.code.github.manifestInit)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.manifestInit(input)
            })
    }

    @Implement(providersContract.code.github.manifestCallback)
    code_github_manifestCallback() {
        return procedure(providersContract.code.github.manifestCallback)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.manifestCallback(input)
            })
    }

    @Implement(providersContract.code.github.createFromPat)
    code_github_createFromPat() {
        return procedure(providersContract.code.github.createFromPat)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.createFromPat(input)
            })
    }

    @Implement(providersContract.code.github.webhook)
    code_github_webhook() {
        return procedure(providersContract.code.github.webhook)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.webhook(input)
            })
    }

    @Implement(providersContract.code.github.listDeploymentRules)
    code_github_listDeploymentRules() {
        return procedure(providersContract.code.github.listDeploymentRules)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.listDeploymentRules(input)
            })
    }

    @Implement(providersContract.code.github.createDeploymentRule)
    code_github_createDeploymentRule() {
        return procedure(providersContract.code.github.createDeploymentRule)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.createDeploymentRule(input)
            })
    }

    @Implement(providersContract.code.github.updateDeploymentRule)
    code_github_updateDeploymentRule() {
        return procedure(providersContract.code.github.updateDeploymentRule)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.updateDeploymentRule(input)
            })
    }

    @Implement(providersContract.code.github.deleteDeploymentRule)
    code_github_deleteDeploymentRule() {
        return procedure(providersContract.code.github.deleteDeploymentRule)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.github.deleteDeploymentRule(input)
            })
    }

    @Implement(providersContract.code.gitlab.list)
    code_gitlab_list() {
        return procedure(providersContract.code.gitlab.list)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.gitlab.list(input)
            })
    }

    @Implement(providersContract.code.gitlab.create)
    code_gitlab_create() {
        return procedure(providersContract.code.gitlab.create)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.gitlab.create(input)
            })
    }

    @Implement(providersContract.code.gitlab.delete)
    code_gitlab_delete() {
        return procedure(providersContract.code.gitlab.delete)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .code.gitlab.delete(input)
            })
    }

    @Implement(providersContract.dns.list)
    dns_list() {
        return procedure(providersContract.dns.list)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.list(input)
            })
    }

    @Implement(providersContract.dns.create)
    dns_create() {
        return procedure(providersContract.dns.create)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.create(input)
            })
    }

    @Implement(providersContract.dns.update)
    dns_update() {
        return procedure(providersContract.dns.update)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.update(input)
            })
    }

    @Implement(providersContract.dns.delete)
    dns_delete() {
        return procedure(providersContract.dns.delete)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.delete(input)
            })
    }

    @Implement(providersContract.dns.checkState)
    dns_checkState() {
        return procedure(providersContract.dns.checkState)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.checkState(input)
            })
    }

    @Implement(providersContract.dns.replaceToken)
    dns_replaceToken() {
        return procedure(providersContract.dns.replaceToken)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.replaceToken(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.listZones)
    dns_cloudflare_listZones() {
        return procedure(providersContract.dns.cloudflare.listZones)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.listZones(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.listRecords)
    dns_cloudflare_listRecords() {
        return procedure(providersContract.dns.cloudflare.listRecords)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.listRecords(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.checkRecord)
    dns_cloudflare_checkRecord() {
        return procedure(providersContract.dns.cloudflare.checkRecord)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.checkRecord(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.createRecord)
    dns_cloudflare_createRecord() {
        return procedure(providersContract.dns.cloudflare.createRecord)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.createRecord(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.updateRecord)
    dns_cloudflare_updateRecord() {
        return procedure(providersContract.dns.cloudflare.updateRecord)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.updateRecord(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.deleteRecord)
    dns_cloudflare_deleteRecord() {
        return procedure(providersContract.dns.cloudflare.deleteRecord)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.deleteRecord(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.listTunnels)
    dns_cloudflare_listTunnels() {
        return procedure(providersContract.dns.cloudflare.listTunnels)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.listTunnels(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.getTunnel)
    dns_cloudflare_getTunnel() {
        return procedure(providersContract.dns.cloudflare.getTunnel)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.getTunnel(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.createTunnel)
    dns_cloudflare_createTunnel() {
        return procedure(providersContract.dns.cloudflare.createTunnel)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.createTunnel(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.deleteTunnel)
    dns_cloudflare_deleteTunnel() {
        return procedure(providersContract.dns.cloudflare.deleteTunnel)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.deleteTunnel(input)
            })
    }

    @Implement(providersContract.dns.cloudflare.getTunnelToken)
    dns_cloudflare_getTunnelToken() {
        return procedure(providersContract.dns.cloudflare.getTunnelToken)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .dns.cloudflare.getTunnelToken(input)
            })
    }

    @Implement(providersContract.registry.list)
    registry_list() {
        return procedure(providersContract.registry.list)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .registry.list(input)
            })
    }

    @Implement(providersContract.registry.create)
    registry_create() {
        return procedure(providersContract.registry.create)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .registry.create(input)
            })
    }

    @Implement(providersContract.registry.update)
    registry_update() {
        return procedure(providersContract.registry.update)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .registry.update(input)
            })
    }

    @Implement(providersContract.registry.delete)
    registry_delete() {
        return procedure(providersContract.registry.delete)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .registry.delete(input)
            })
    }

    @Implement(providersContract.registry.checkConnection)
    registry_checkConnection() {
        return procedure(providersContract.registry.checkConnection)
            .use(
                accessDelegated(
                    'fleet decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('fleet', providersContract)
                    .registry.checkConnection(input)
            })
    }
}
