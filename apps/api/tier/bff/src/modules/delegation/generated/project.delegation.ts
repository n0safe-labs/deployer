/**
 * GENERATED — the `project` surface, delegated to `project`.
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
import { projectContract } from '@deployer/project-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ProjectDelegationController {
    @Implement(projectContract.list)
    list() {
        return procedure(projectContract.list)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .list(input)
            })
    }

    @Implement(projectContract.findById)
    findById() {
        return procedure(projectContract.findById)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .findById(input)
            })
    }

    @Implement(projectContract.create)
    create() {
        return procedure(projectContract.create)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .create(input)
            })
    }

    @Implement(projectContract.update)
    update() {
        return procedure(projectContract.update)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .update(input)
            })
    }

    @Implement(projectContract.delete)
    delete() {
        return procedure(projectContract.delete)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .delete(input)
            })
    }

    @Implement(projectContract.getCollaborators)
    getCollaborators() {
        return procedure(projectContract.getCollaborators)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getCollaborators(input)
            })
    }

    @Implement(projectContract.inviteCollaborator)
    inviteCollaborator() {
        return procedure(projectContract.inviteCollaborator)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .inviteCollaborator(input)
            })
    }

    @Implement(projectContract.updateCollaborator)
    updateCollaborator() {
        return procedure(projectContract.updateCollaborator)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateCollaborator(input)
            })
    }

    @Implement(projectContract.removeCollaborator)
    removeCollaborator() {
        return procedure(projectContract.removeCollaborator)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .removeCollaborator(input)
            })
    }

    @Implement(projectContract.transferOwnership)
    transferOwnership() {
        return procedure(projectContract.transferOwnership)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .transferOwnership(input)
            })
    }

    @Implement(projectContract.listEnvironments)
    listEnvironments() {
        return procedure(projectContract.listEnvironments)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listEnvironments(input)
            })
    }

    @Implement(projectContract.getEnvironment)
    getEnvironment() {
        return procedure(projectContract.getEnvironment)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getEnvironment(input)
            })
    }

    @Implement(projectContract.createEnvironment)
    createEnvironment() {
        return procedure(projectContract.createEnvironment)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .createEnvironment(input)
            })
    }

    @Implement(projectContract.updateEnvironment)
    updateEnvironment() {
        return procedure(projectContract.updateEnvironment)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateEnvironment(input)
            })
    }

    @Implement(projectContract.deleteEnvironment)
    deleteEnvironment() {
        return procedure(projectContract.deleteEnvironment)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .deleteEnvironment(input)
            })
    }

    @Implement(projectContract.cloneEnvironment)
    cloneEnvironment() {
        return procedure(projectContract.cloneEnvironment)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .cloneEnvironment(input)
            })
    }

    @Implement(projectContract.listEnvironmentVariables)
    listEnvironmentVariables() {
        return procedure(projectContract.listEnvironmentVariables)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listEnvironmentVariables(input)
            })
    }

    @Implement(projectContract.createEnvironmentVariable)
    createEnvironmentVariable() {
        return procedure(projectContract.createEnvironmentVariable)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .createEnvironmentVariable(input)
            })
    }

    @Implement(projectContract.updateEnvironmentVariable)
    updateEnvironmentVariable() {
        return procedure(projectContract.updateEnvironmentVariable)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateEnvironmentVariable(input)
            })
    }

    @Implement(projectContract.deleteEnvironmentVariable)
    deleteEnvironmentVariable() {
        return procedure(projectContract.deleteEnvironmentVariable)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .deleteEnvironmentVariable(input)
            })
    }

    @Implement(projectContract.updateEnvironmentVariables)
    updateEnvironmentVariables() {
        return procedure(projectContract.updateEnvironmentVariables)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateEnvironmentVariables(input)
            })
    }

    @Implement(projectContract.resolveEnvironmentVariables)
    resolveEnvironmentVariables() {
        return procedure(projectContract.resolveEnvironmentVariables)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .resolveEnvironmentVariables(input)
            })
    }

    @Implement(projectContract.resolveServiceEnvironmentVariables)
    resolveServiceEnvironmentVariables() {
        return procedure(projectContract.resolveServiceEnvironmentVariables)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .resolveServiceEnvironmentVariables(input)
            })
    }

    @Implement(projectContract.listServiceEnvironmentLinks)
    listServiceEnvironmentLinks() {
        return procedure(projectContract.listServiceEnvironmentLinks)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listServiceEnvironmentLinks(input)
            })
    }

    @Implement(projectContract.upsertServiceEnvironmentLink)
    upsertServiceEnvironmentLink() {
        return procedure(projectContract.upsertServiceEnvironmentLink)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .upsertServiceEnvironmentLink(input)
            })
    }

    @Implement(projectContract.listVariableTemplates)
    listVariableTemplates() {
        return procedure(projectContract.listVariableTemplates)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listVariableTemplates(input)
            })
    }

    @Implement(projectContract.getVariableTemplate)
    getVariableTemplate() {
        return procedure(projectContract.getVariableTemplate)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getVariableTemplate(input)
            })
    }

    @Implement(projectContract.createVariableTemplate)
    createVariableTemplate() {
        return procedure(projectContract.createVariableTemplate)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .createVariableTemplate(input)
            })
    }

    @Implement(projectContract.updateVariableTemplate)
    updateVariableTemplate() {
        return procedure(projectContract.updateVariableTemplate)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateVariableTemplate(input)
            })
    }

    @Implement(projectContract.deleteVariableTemplate)
    deleteVariableTemplate() {
        return procedure(projectContract.deleteVariableTemplate)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .deleteVariableTemplate(input)
            })
    }

    @Implement(projectContract.listVariableGroups)
    listVariableGroups() {
        return procedure(projectContract.listVariableGroups)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listVariableGroups(input)
            })
    }

    @Implement(projectContract.createVariableGroup)
    createVariableGroup() {
        return procedure(projectContract.createVariableGroup)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .createVariableGroup(input)
            })
    }

    @Implement(projectContract.updateVariableGroup)
    updateVariableGroup() {
        return procedure(projectContract.updateVariableGroup)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateVariableGroup(input)
            })
    }

    @Implement(projectContract.deleteVariableGroup)
    deleteVariableGroup() {
        return procedure(projectContract.deleteVariableGroup)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .deleteVariableGroup(input)
            })
    }

    @Implement(projectContract.attachVariableGroup)
    attachVariableGroup() {
        return procedure(projectContract.attachVariableGroup)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .attachVariableGroup(input)
            })
    }

    @Implement(projectContract.detachVariableGroup)
    detachVariableGroup() {
        return procedure(projectContract.detachVariableGroup)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .detachVariableGroup(input)
            })
    }

    @Implement(projectContract.getGeneralConfig)
    getGeneralConfig() {
        return procedure(projectContract.getGeneralConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getGeneralConfig(input)
            })
    }

    @Implement(projectContract.updateGeneralConfig)
    updateGeneralConfig() {
        return procedure(projectContract.updateGeneralConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateGeneralConfig(input)
            })
    }

    @Implement(projectContract.getEnvironmentConfig)
    getEnvironmentConfig() {
        return procedure(projectContract.getEnvironmentConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getEnvironmentConfig(input)
            })
    }

    @Implement(projectContract.updateEnvironmentConfig)
    updateEnvironmentConfig() {
        return procedure(projectContract.updateEnvironmentConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateEnvironmentConfig(input)
            })
    }

    @Implement(projectContract.getDeploymentConfig)
    getDeploymentConfig() {
        return procedure(projectContract.getDeploymentConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getDeploymentConfig(input)
            })
    }

    @Implement(projectContract.updateDeploymentConfig)
    updateDeploymentConfig() {
        return procedure(projectContract.updateDeploymentConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateDeploymentConfig(input)
            })
    }

    @Implement(projectContract.getSecurityConfig)
    getSecurityConfig() {
        return procedure(projectContract.getSecurityConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getSecurityConfig(input)
            })
    }

    @Implement(projectContract.updateSecurityConfig)
    updateSecurityConfig() {
        return procedure(projectContract.updateSecurityConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateSecurityConfig(input)
            })
    }

    @Implement(projectContract.getResourceConfig)
    getResourceConfig() {
        return procedure(projectContract.getResourceConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getResourceConfig(input)
            })
    }

    @Implement(projectContract.updateResourceConfig)
    updateResourceConfig() {
        return procedure(projectContract.updateResourceConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateResourceConfig(input)
            })
    }

    @Implement(projectContract.getNotificationConfig)
    getNotificationConfig() {
        return procedure(projectContract.getNotificationConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getNotificationConfig(input)
            })
    }

    @Implement(projectContract.updateNotificationConfig)
    updateNotificationConfig() {
        return procedure(projectContract.updateNotificationConfig)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateNotificationConfig(input)
            })
    }

    @Implement(projectContract.getEnvironmentStatus)
    getEnvironmentStatus() {
        return procedure(projectContract.getEnvironmentStatus)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getEnvironmentStatus(input)
            })
    }

    @Implement(projectContract.getAllEnvironmentStatuses)
    getAllEnvironmentStatuses() {
        return procedure(projectContract.getAllEnvironmentStatuses)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getAllEnvironmentStatuses(input)
            })
    }

    @Implement(projectContract.refreshEnvironmentStatus)
    refreshEnvironmentStatus() {
        return procedure(projectContract.refreshEnvironmentStatus)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .refreshEnvironmentStatus(input)
            })
    }

    @Implement(projectContract.streamQuery)
    streamQuery() {
        return procedure(projectContract.streamQuery)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .streamQuery(input)
            })
    }

    @Implement(projectContract.getNetwork)
    getNetwork() {
        return procedure(projectContract.getNetwork)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getNetwork(input)
            })
    }

    @Implement(projectContract.updateNetwork)
    updateNetwork() {
        return procedure(projectContract.updateNetwork)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateNetwork(input)
            })
    }

    @Implement(projectContract.listDeploymentRules)
    listDeploymentRules() {
        return procedure(projectContract.listDeploymentRules)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listDeploymentRules(input)
            })
    }

    @Implement(projectContract.createDeploymentRule)
    createDeploymentRule() {
        return procedure(projectContract.createDeploymentRule)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .createDeploymentRule(input)
            })
    }

    @Implement(projectContract.updateDeploymentRule)
    updateDeploymentRule() {
        return procedure(projectContract.updateDeploymentRule)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateDeploymentRule(input)
            })
    }

    @Implement(projectContract.deleteDeploymentRule)
    deleteDeploymentRule() {
        return procedure(projectContract.deleteDeploymentRule)
            .use(
                accessDelegated(
                    'project decides this procedure; the BFF forwards the caller credentials'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .deleteDeploymentRule(input)
            })
    }
}
