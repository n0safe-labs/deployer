/**
 * GENERATED — the `project` surface, delegated to `project`.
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

import { procedure } from '@deployer/nest-effect'
import { projectContract } from '@deployer/project-contracts'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class ProjectDelegationController {
    @Implement(projectContract.list)
    list() {
        return procedure(projectContract.list).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .list(input)
        })
    }

    @Implement(projectContract.findById)
    findById() {
        return procedure(projectContract.findById).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .findById(input)
        })
    }

    @Implement(projectContract.create)
    create() {
        return procedure(projectContract.create).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .create(input)
        })
    }

    @Implement(projectContract.update)
    update() {
        return procedure(projectContract.update).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .update(input)
        })
    }

    @Implement(projectContract.delete)
    delete() {
        return procedure(projectContract.delete).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .delete(input)
        })
    }

    @Implement(projectContract.getCollaborators)
    getCollaborators() {
        return procedure(projectContract.getCollaborators).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .getCollaborators(input)
        })
    }

    @Implement(projectContract.inviteCollaborator)
    inviteCollaborator() {
        return procedure(projectContract.inviteCollaborator).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .inviteCollaborator(input)
        })
    }

    @Implement(projectContract.updateCollaborator)
    updateCollaborator() {
        return procedure(projectContract.updateCollaborator).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .updateCollaborator(input)
        })
    }

    @Implement(projectContract.removeCollaborator)
    removeCollaborator() {
        return procedure(projectContract.removeCollaborator).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .removeCollaborator(input)
        })
    }

    @Implement(projectContract.listEnvironments)
    listEnvironments() {
        return procedure(projectContract.listEnvironments).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .listEnvironments(input)
        })
    }

    @Implement(projectContract.getEnvironment)
    getEnvironment() {
        return procedure(projectContract.getEnvironment).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .getEnvironment(input)
        })
    }

    @Implement(projectContract.createEnvironment)
    createEnvironment() {
        return procedure(projectContract.createEnvironment).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .createEnvironment(input)
        })
    }

    @Implement(projectContract.updateEnvironment)
    updateEnvironment() {
        return procedure(projectContract.updateEnvironment).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .updateEnvironment(input)
        })
    }

    @Implement(projectContract.deleteEnvironment)
    deleteEnvironment() {
        return procedure(projectContract.deleteEnvironment).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .deleteEnvironment(input)
        })
    }

    @Implement(projectContract.cloneEnvironment)
    cloneEnvironment() {
        return procedure(projectContract.cloneEnvironment).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .cloneEnvironment(input)
        })
    }

    @Implement(projectContract.listServiceEnvironmentLinks)
    listServiceEnvironmentLinks() {
        return procedure(projectContract.listServiceEnvironmentLinks).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listServiceEnvironmentLinks(input)
            }
        )
    }

    @Implement(projectContract.upsertServiceEnvironmentLink)
    upsertServiceEnvironmentLink() {
        return procedure(projectContract.upsertServiceEnvironmentLink).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .upsertServiceEnvironmentLink(input)
            }
        )
    }

    @Implement(projectContract.listVariableTemplates)
    listVariableTemplates() {
        return procedure(projectContract.listVariableTemplates).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listVariableTemplates(input)
            }
        )
    }

    @Implement(projectContract.getVariableTemplate)
    getVariableTemplate() {
        return procedure(projectContract.getVariableTemplate).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getVariableTemplate(input)
            }
        )
    }

    @Implement(projectContract.createVariableTemplate)
    createVariableTemplate() {
        return procedure(projectContract.createVariableTemplate).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .createVariableTemplate(input)
            }
        )
    }

    @Implement(projectContract.updateVariableTemplate)
    updateVariableTemplate() {
        return procedure(projectContract.updateVariableTemplate).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateVariableTemplate(input)
            }
        )
    }

    @Implement(projectContract.deleteVariableTemplate)
    deleteVariableTemplate() {
        return procedure(projectContract.deleteVariableTemplate).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .deleteVariableTemplate(input)
            }
        )
    }

    @Implement(projectContract.getGeneralConfig)
    getGeneralConfig() {
        return procedure(projectContract.getGeneralConfig).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .getGeneralConfig(input)
        })
    }

    @Implement(projectContract.updateGeneralConfig)
    updateGeneralConfig() {
        return procedure(projectContract.updateGeneralConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateGeneralConfig(input)
            }
        )
    }

    @Implement(projectContract.getEnvironmentConfig)
    getEnvironmentConfig() {
        return procedure(projectContract.getEnvironmentConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getEnvironmentConfig(input)
            }
        )
    }

    @Implement(projectContract.updateEnvironmentConfig)
    updateEnvironmentConfig() {
        return procedure(projectContract.updateEnvironmentConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateEnvironmentConfig(input)
            }
        )
    }

    @Implement(projectContract.getDeploymentConfig)
    getDeploymentConfig() {
        return procedure(projectContract.getDeploymentConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getDeploymentConfig(input)
            }
        )
    }

    @Implement(projectContract.updateDeploymentConfig)
    updateDeploymentConfig() {
        return procedure(projectContract.updateDeploymentConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateDeploymentConfig(input)
            }
        )
    }

    @Implement(projectContract.getSecurityConfig)
    getSecurityConfig() {
        return procedure(projectContract.getSecurityConfig).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .getSecurityConfig(input)
        })
    }

    @Implement(projectContract.updateSecurityConfig)
    updateSecurityConfig() {
        return procedure(projectContract.updateSecurityConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateSecurityConfig(input)
            }
        )
    }

    @Implement(projectContract.getResourceConfig)
    getResourceConfig() {
        return procedure(projectContract.getResourceConfig).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .getResourceConfig(input)
        })
    }

    @Implement(projectContract.updateResourceConfig)
    updateResourceConfig() {
        return procedure(projectContract.updateResourceConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateResourceConfig(input)
            }
        )
    }

    @Implement(projectContract.getNotificationConfig)
    getNotificationConfig() {
        return procedure(projectContract.getNotificationConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getNotificationConfig(input)
            }
        )
    }

    @Implement(projectContract.updateNotificationConfig)
    updateNotificationConfig() {
        return procedure(projectContract.updateNotificationConfig).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateNotificationConfig(input)
            }
        )
    }

    @Implement(projectContract.getEnvironmentStatus)
    getEnvironmentStatus() {
        return procedure(projectContract.getEnvironmentStatus).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getEnvironmentStatus(input)
            }
        )
    }

    @Implement(projectContract.getAllEnvironmentStatuses)
    getAllEnvironmentStatuses() {
        return procedure(projectContract.getAllEnvironmentStatuses).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .getAllEnvironmentStatuses(input)
            }
        )
    }

    @Implement(projectContract.refreshEnvironmentStatus)
    refreshEnvironmentStatus() {
        return procedure(projectContract.refreshEnvironmentStatus).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .refreshEnvironmentStatus(input)
            }
        )
    }

    @Implement(projectContract.streamQuery)
    streamQuery() {
        return procedure(projectContract.streamQuery).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .streamQuery(input)
        })
    }

    @Implement(projectContract.getNetwork)
    getNetwork() {
        return procedure(projectContract.getNetwork).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .getNetwork(input)
        })
    }

    @Implement(projectContract.updateNetwork)
    updateNetwork() {
        return procedure(projectContract.updateNetwork).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', projectContract)
                .updateNetwork(input)
        })
    }

    @Implement(projectContract.listDeploymentRules)
    listDeploymentRules() {
        return procedure(projectContract.listDeploymentRules).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .listDeploymentRules(input)
            }
        )
    }

    @Implement(projectContract.createDeploymentRule)
    createDeploymentRule() {
        return procedure(projectContract.createDeploymentRule).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .createDeploymentRule(input)
            }
        )
    }

    @Implement(projectContract.updateDeploymentRule)
    updateDeploymentRule() {
        return procedure(projectContract.updateDeploymentRule).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .updateDeploymentRule(input)
            }
        )
    }

    @Implement(projectContract.deleteDeploymentRule)
    deleteDeploymentRule() {
        return procedure(projectContract.deleteDeploymentRule).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', projectContract)
                    .deleteDeploymentRule(input)
            }
        )
    }
}
