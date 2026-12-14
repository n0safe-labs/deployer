import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessDeferred,
    accessDelegated,
    accessPublic,
    accessRequired,
    accessSelf,
    procedure,
} from '@deployer/nest-effect'
import { projectContract } from '@deployer/project-contracts'
import {
    requireAuth,
    requirePlatformRole,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PreviewTopologyService } from '@/modules/service/services/preview-topology/preview-topology.service'

import {
    EnvVar,
    Member,
    Project,
    Template,
} from '@project/core/access/project.resources'
import { requireProjectReads } from '@project/core/access/require-reads'
import {
    actorFromContext,
    isPlatformAdmin,
} from '@deployer/shared/core/utils/actor.utils'
import { ProjectStore } from '@project/modules/project/repositories/project.repository'

import { DeploymentRuleService } from '../services/deployment-rule/deployment-rule.service'
import { EnvironmentStatusService } from '../services/environment-status/environment-status.service'
import { EnvironmentVariableService } from '../services/environment-variable/environment-variable.service'
import { ProjectNetworkService } from '../services/project-network.service'
import { ProjectService } from '../services/project/project.service'
import { VariableGroupService } from '../services/variable-group/variable-group.service'

/**
 * The project domain's oRPC surface.
 *
 * Every method binds a contract procedure, takes the actor from the context and
 * delegates to a service resolved from the module's Effect context. Rules live
 * in the service; the `.effect()` boundary is the request boundary that maps failures.
 */
@Controller()
export class ProjectController {
    // ========================================
    // CORE CRUD
    // ========================================

    @Implement(projectContract.list)
    list() {
        return procedure(projectContract.list)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the list is narrowed to the caller's projects in SQL; every returned project is read-checked"
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                const page = yield* projects.listProjects(
                    input.query,
                    actorFromContext(context)
                )
                yield* requireProjectReads(
                    page.data.map((project) => project.id)
                )
                return page
            })
    }

    @Implement(projectContract.findById)
    findById() {
        return procedure(projectContract.findById)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getProjectById(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.create)
    create() {
        return procedure(projectContract.create)
            .use(requireAuth())
            .use(accessRequired(Project.can('create')))
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                // The create contract is COMPACT input (body-only schema) — `input`
                // IS the create payload, not `input.body`.
                const project = yield* projects.createProject(
                    {
                        ...input,
                        ownerId: actorFromContext(context).userId,
                    },
                    actorFromContext(context).role
                )
                return { status: 201 as const, headers: {}, body: project }
            })
    }

    @Implement(projectContract.update)
    update() {
        return procedure(projectContract.update)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) => Project.can('write').on(input.id))
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                const { id, ...data } = input
                return yield* projects.updateProject(
                    id,
                    actorFromContext(context).userId,
                    data
                )
            })
    }

    @Implement(projectContract.setPlan)
    setPlan() {
        return procedure(projectContract.setPlan)
            .use(requireAuth())
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .use(
                accessDelegated(
                    'platform plan changes are a platform-administrator decision; the role gate above is the policy'
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.setPlan(
                    input.params.id,
                    input.body.planId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.delete)
    delete() {
        return procedure(projectContract.delete)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('delete').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                yield* projects.deleteProject(
                    input.params.id,
                    actorFromContext(context).userId
                )
                return { success: true }
            })
    }

    // ========================================
    // COLLABORATORS
    // ========================================

    @Implement(projectContract.getCollaborators)
    getCollaborators() {
        return procedure(projectContract.getCollaborators)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Member.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                const collaborators = yield* projects.getCollaborators(
                    input.params.id,
                    actorFromContext(context).userId
                )
                return { collaborators }
            })
    }

    @Implement(projectContract.inviteCollaborator)
    inviteCollaborator() {
        return procedure(projectContract.inviteCollaborator)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Member.can('invite').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.inviteCollaborator(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.updateCollaborator)
    updateCollaborator() {
        return procedure(projectContract.updateCollaborator)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Member.can('role:write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                // body is optional (all fields optional) — coalesce to {}.
                return yield* projects.updateCollaborator(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.userId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.removeCollaborator)
    removeCollaborator() {
        return procedure(projectContract.removeCollaborator)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Member.can('remove').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                yield* projects.removeCollaborator(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.userId
                )
                return {
                    success: true,
                    message: 'Collaborator removed successfully',
                }
            })
    }

    @Implement(projectContract.transferOwnership)
    transferOwnership() {
        return procedure(projectContract.transferOwnership)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    // Membership writes need the admin capability; the service
                    // narrows this to the OWNER, which is a project-row fact.
                    // Delegates to the offer use case: ownership moves only
                    // when the target accepts.
                    Member.can('role:write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.offerTransfer(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body.userId,
                    input.body.note
                )
            })
    }

    @Implement(projectContract.listInvitations)
    listInvitations() {
        return procedure(projectContract.listInvitations)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Member.can('invite').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.listInvitations(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.revokeInvitation)
    revokeInvitation() {
        return procedure(projectContract.revokeInvitation)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Member.can('invite').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.revokeInvitation(
                    input.params.id,
                    input.params.invitationId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.previewInvitation)
    previewInvitation() {
        return procedure(projectContract.previewInvitation)
            .use(
                accessPublic(
                    'the invitation token is the credential; the preview reveals only project name, role and expiry'
                )
            )
            .effect(function* ({ input }) {
                const projects = yield* ProjectService
                return yield* projects.previewInvitation(input.params.token)
            })
    }

    @Implement(projectContract.acceptInvitation)
    acceptInvitation() {
        return procedure(projectContract.acceptInvitation)
            .use(requireAuth())
            .use(
                accessSelf(
                    'accepting your own invitation',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.acceptInvitation(
                    input.params.token,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.transferPreview)
    transferPreview() {
        return procedure(projectContract.transferPreview)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.previewTransfer(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.query.userId
                )
            })
    }

    @Implement(projectContract.getTransferOffer)
    getTransferOffer() {
        return procedure(projectContract.getTransferOffer)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getTransferOffer(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.acceptTransfer)
    acceptTransfer() {
        return procedure(projectContract.acceptTransfer)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the service proves the caller is the offer's target after loading it"
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.acceptTransfer(
                    input.params.transferId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.declineTransfer)
    declineTransfer() {
        return procedure(projectContract.declineTransfer)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the service proves the caller is the offer's target after loading it"
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.declineTransfer(
                    input.params.transferId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.cancelTransfer)
    cancelTransfer() {
        return procedure(projectContract.cancelTransfer)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.cancelTransfer(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.archiveProject)
    archiveProject() {
        return procedure(projectContract.archiveProject)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.archiveProject(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.restoreProject)
    restoreProject() {
        return procedure(projectContract.restoreProject)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.restoreProject(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    // ========================================
    // ENVIRONMENTS
    // ========================================

    @Implement(projectContract.listEnvironments)
    listEnvironments() {
        return procedure(projectContract.listEnvironments)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                const envs = yield* projects.listEnvironments(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.query?.kind
                )
                return { environments: envs }
            })
    }

    @Implement(projectContract.getEnvironment)
    getEnvironment() {
        return procedure(projectContract.getEnvironment)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getEnvironment(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.environmentId
                )
            })
    }

    @Implement(projectContract.createEnvironment)
    createEnvironment() {
        return procedure(projectContract.createEnvironment)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.createEnvironment(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.updateEnvironment)
    updateEnvironment() {
        return procedure(projectContract.updateEnvironment)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateEnvironment(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.environmentId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.deleteEnvironment)
    deleteEnvironment() {
        return procedure(projectContract.deleteEnvironment)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                yield* projects.deleteEnvironment(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.environmentId
                )
                return {
                    success: true,
                    message: 'Environment deleted successfully',
                }
            })
    }

    @Implement(projectContract.cloneEnvironment)
    cloneEnvironment() {
        return procedure(projectContract.cloneEnvironment)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.cloneEnvironment(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.environmentId,
                    input.body
                )
            })
    }

    // ========================================
    // PER-ENVIRONMENT VARIABLES
    // ========================================

    @Implement(projectContract.listEnvironmentVariables)
    listEnvironmentVariables() {
        return procedure(projectContract.listEnvironmentVariables)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                return yield* variables.list(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.createEnvironmentVariable)
    createEnvironmentVariable() {
        return procedure(projectContract.createEnvironmentVariable)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                return yield* variables.create(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.updateEnvironmentVariable)
    updateEnvironmentVariable() {
        return procedure(projectContract.updateEnvironmentVariable)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                return yield* variables.update(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId,
                    input.params.variableId,
                    // An empty PATCH is valid: it changes nothing and still answers
                    // with the row, so a form that only toggled nothing is not an error.
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.rotateEnvironmentVariable)
    rotateEnvironmentVariable() {
        return procedure(projectContract.rotateEnvironmentVariable)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                return yield* variables.rotate(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId,
                    input.params.variableId,
                    input.body
                )
            })
    }

    /**
     * The system-actor door (`B09`): the runtime's rotation scheduler calls it
     * with a signed `aud: project` claim. The project generates and stores the
     * value; the answer is the key and the instant, never the secret.
     */
    @Implement(projectContract.rotateEnvironmentVariableScheduled)
    rotateEnvironmentVariableScheduled() {
        return procedure(projectContract.rotateEnvironmentVariableScheduled)
            .use(requireSystemActor('project'))
            .use(
                accessDelegated(
                    'the runtime signs the system-actor claim that authenticates this call; the project keeps the existence, secret-type and generation checks'
                )
            )
            .effect(function* ({ input }) {
                const variables = yield* EnvironmentVariableService
                return yield* variables.rotateScheduled(
                    input.params.id,
                    input.params.environmentId,
                    input.params.variableId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.deleteEnvironmentVariable)
    deleteEnvironmentVariable() {
        return procedure(projectContract.deleteEnvironmentVariable)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                yield* variables.delete(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId,
                    input.params.variableId
                )
                return {
                    success: true,
                    message: 'Environment variable deleted successfully',
                }
            })
    }

    @Implement(projectContract.updateEnvironmentVariables)
    updateEnvironmentVariables() {
        return procedure(projectContract.updateEnvironmentVariables)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                return yield* variables.replace(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.resolveServiceEnvironmentVariables)
    resolveServiceEnvironmentVariables() {
        return procedure(projectContract.resolveServiceEnvironmentVariables)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                const topology = yield* PreviewTopologyService
                const required = (input.query?.required ?? '')
                    .split(',')
                    .map((key) => key.trim())
                    .filter((key) => key.length > 0)
                // PROJ-164: the preview engine's hops are the only source for how a
                // preview resolves its dependencies; without them the matrix falls
                // back to the edge's release policy for every environment.
                const preview = yield* topology.resolve(
                    input.params.serviceId,
                    {
                        environment: 'preview',
                    }
                )
                const previewNodes = new Map(
                    preview.nodes
                        // `root` is the service itself, not a dependency.
                        .filter(
                            (node) =>
                                node.resolution !== 'root' &&
                                // A legacy `derive` hop with no PR/branch input has
                                // no environment to resolve against.
                                node.targetEnvironment !== 'undefined'
                        )
                        // Keyed by the DEPENDENCY's id: that is what an edge looks up.
                        .map((node) => [node.serviceId, node] as const)
                )
                return yield* variables.resolveForService(
                    input.params.id,
                    input.params.serviceId,
                    actorFromContext(context).userId,
                    required,
                    previewNodes
                )
            })
    }

    @Implement(projectContract.resolveEnvironmentVariables)
    resolveEnvironmentVariables() {
        return procedure(projectContract.resolveEnvironmentVariables)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const variables = yield* EnvironmentVariableService
                return yield* variables.resolve(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId,
                    input.query?.serviceId
                )
            })
    }

    // ========================================
    // SERVICE × ENVIRONMENT LINKS
    // ========================================

    @Implement(projectContract.listServiceEnvironmentLinks)
    listServiceEnvironmentLinks() {
        return procedure(projectContract.listServiceEnvironmentLinks)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                const links = yield* projects.listServiceEnvironmentLinks(
                    input.params.id,
                    actorFromContext(context).userId
                )
                return { links }
            })
    }

    @Implement(projectContract.upsertServiceEnvironmentLink)
    upsertServiceEnvironmentLink() {
        return procedure(projectContract.upsertServiceEnvironmentLink)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.upsertServiceEnvironmentLink(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    // ========================================
    // NETWORK CONFIGURATION (DNS provider + zone + records)
    // ========================================

    @Implement(projectContract.getNetwork)
    getNetwork() {
        return procedure(projectContract.getNetwork)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const network = yield* ProjectNetworkService
                return yield* network.getNetwork(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.updateNetwork)
    updateNetwork() {
        return procedure(projectContract.updateNetwork)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const network = yield* ProjectNetworkService
                return yield* network.updateNetwork(
                    input.params.id,
                    input.body ?? {},
                    actorFromContext(context).userId
                )
            })
    }

    // ========================================
    // VARIABLE TEMPLATES
    // ========================================

    @Implement(projectContract.listVariableTemplates)
    listVariableTemplates() {
        return procedure(projectContract.listVariableTemplates)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Template.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                const templates = yield* projects.listVariableTemplates(
                    input.params.id,
                    actorFromContext(context).userId
                )
                return { templates }
            })
    }

    @Implement(projectContract.getVariableTemplate)
    getVariableTemplate() {
        return procedure(projectContract.getVariableTemplate)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Template.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getVariableTemplate(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.templateId
                )
            })
    }

    @Implement(projectContract.createVariableTemplate)
    createVariableTemplate() {
        return procedure(projectContract.createVariableTemplate)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Template.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.createVariableTemplate(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.updateVariableTemplate)
    updateVariableTemplate() {
        return procedure(projectContract.updateVariableTemplate)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Template.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateVariableTemplate(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.templateId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.deleteVariableTemplate)
    deleteVariableTemplate() {
        return procedure(projectContract.deleteVariableTemplate)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Template.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                yield* projects.deleteVariableTemplate(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.templateId
                )
                return {
                    success: true,
                    message: 'Template deleted successfully',
                }
            })
    }

    // ========================================
    // SHARED VARIABLE GROUPS (PROJ-026)
    // ========================================

    @Implement(projectContract.listVariableGroups)
    listVariableGroups() {
        return procedure(projectContract.listVariableGroups)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const groups = yield* VariableGroupService
                return yield* groups.list(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.createVariableGroup)
    createVariableGroup() {
        return procedure(projectContract.createVariableGroup)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const groups = yield* VariableGroupService
                return yield* groups.create(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.updateVariableGroup)
    updateVariableGroup() {
        return procedure(projectContract.updateVariableGroup)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const groups = yield* VariableGroupService
                return yield* groups.update(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.deleteVariableGroup)
    deleteVariableGroup() {
        return procedure(projectContract.deleteVariableGroup)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const groups = yield* VariableGroupService
                return yield* groups.delete(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.groupId,
                    { detach: input.query?.detach === 'true' }
                )
            })
    }

    @Implement(projectContract.attachVariableGroup)
    attachVariableGroup() {
        return procedure(projectContract.attachVariableGroup)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const groups = yield* VariableGroupService
                return yield* groups.attach(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.body
                )
            })
    }

    @Implement(projectContract.detachVariableGroup)
    detachVariableGroup() {
        return procedure(projectContract.detachVariableGroup)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const groups = yield* VariableGroupService
                return yield* groups.detach(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.groupId,
                    input.params.attachmentId
                )
            })
    }

    // ========================================
    // CONFIGURATION
    // ========================================

    @Implement(projectContract.getGeneralConfig)
    getGeneralConfig() {
        return procedure(projectContract.getGeneralConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getGeneralConfig(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.updateGeneralConfig)
    updateGeneralConfig() {
        return procedure(projectContract.updateGeneralConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateGeneralConfig(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.getEnvironmentConfig)
    getEnvironmentConfig() {
        return procedure(projectContract.getEnvironmentConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getEnvironmentConfig(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.updateEnvironmentConfig)
    updateEnvironmentConfig() {
        return procedure(projectContract.updateEnvironmentConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    EnvVar.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateEnvironmentConfig(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.getDeploymentConfig)
    getDeploymentConfig() {
        return procedure(projectContract.getDeploymentConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getDeploymentConfig(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.updateDeploymentConfig)
    updateDeploymentConfig() {
        return procedure(projectContract.updateDeploymentConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateDeploymentConfig(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.getSecurityConfig)
    getSecurityConfig() {
        return procedure(projectContract.getSecurityConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getSecurityConfig(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.updateSecurityConfig)
    updateSecurityConfig() {
        return procedure(projectContract.updateSecurityConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateSecurityConfig(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.getResourceConfig)
    getResourceConfig() {
        return procedure(projectContract.getResourceConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getResourceConfig(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.updateResourceConfig)
    updateResourceConfig() {
        return procedure(projectContract.updateResourceConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateResourceConfig(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body ?? {}
                )
            })
    }

    @Implement(projectContract.getNotificationConfig)
    getNotificationConfig() {
        return procedure(projectContract.getNotificationConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.getNotificationConfig(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.updateNotificationConfig)
    updateNotificationConfig() {
        return procedure(projectContract.updateNotificationConfig)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const projects = yield* ProjectService
                return yield* projects.updateNotificationConfig(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body ?? {}
                )
            })
    }

    // ========================================
    // UTILITIES
    // ========================================

    @Implement(projectContract.getEnvironmentStatus)
    getEnvironmentStatus() {
        return procedure(projectContract.getEnvironmentStatus)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const status = yield* EnvironmentStatusService
                return yield* status.get(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.getAllEnvironmentStatuses)
    getAllEnvironmentStatuses() {
        return procedure(projectContract.getAllEnvironmentStatuses)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const status = yield* EnvironmentStatusService
                return yield* status.list(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.refreshEnvironmentStatus)
    refreshEnvironmentStatus() {
        return procedure(projectContract.refreshEnvironmentStatus)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const status = yield* EnvironmentStatusService
                return yield* status.refresh(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId
                )
            })
    }

    // ========================================
    // DEPLOYMENT RULES
    // ========================================

    @Implement(projectContract.listDeploymentRules)
    listDeploymentRules() {
        return procedure(projectContract.listDeploymentRules)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const rules = yield* DeploymentRuleService
                return yield* rules.list(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.createDeploymentRule)
    createDeploymentRule() {
        return procedure(projectContract.createDeploymentRule)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const rules = yield* DeploymentRuleService
                return yield* rules.create(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.updateDeploymentRule)
    updateDeploymentRule() {
        return procedure(projectContract.updateDeploymentRule)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const rules = yield* DeploymentRuleService
                return yield* rules.update(
                    input.params.id,
                    input.params.ruleId,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.deleteDeploymentRule)
    deleteDeploymentRule() {
        return procedure(projectContract.deleteDeploymentRule)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const rules = yield* DeploymentRuleService
                return yield* rules.delete(
                    input.params.id,
                    input.params.ruleId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.streamQuery)
    streamQuery() {
        return procedure(projectContract.streamQuery)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the stream is narrowed to the caller's projects; every project it can emit is read-checked"
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const projects = yield* ProjectService
                const stream = yield* projects.streamQueryEvents(
                    input.query,
                    actor
                )
                // A stream may name one project or none. Naming one is a read of it; an unfiltered stream is the
                // caller's own projects (a platform admin sees all), so every project it can emit is checked.
                const ids = input.query.projectId
                    ? [input.query.projectId]
                    : isPlatformAdmin(actor.role)
                      ? []
                      : yield* (yield* ProjectStore).findAccessibleProjectIds(
                            actor.userId
                        )
                yield* requireProjectReads(ids)
                return stream
            })
    }
}
