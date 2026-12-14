import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@orpc/nest', () => ({ Implement: () => () => undefined }))
vi.mock('@deployer/nest-effect', () => {
    const builder = {
        use: () => builder,
        effect: (handler: unknown) => ({ handler }),
    }
    const requirement = {
        on: () => requirement,
        as: () => requirement,
        orSelf: () => requirement,
    }
    return {
        procedure: () => builder,
        accessRequired: () => ({}),
        accessDeferred: () => ({}),
        accessPublic: () => ({}),
        accessSelf: () => ({}),
        defineResource: () => ({ can: () => requirement, require: () => ({}) }),
        DecisionLedger: {},
    }
})
vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    () => ({
        requireAuth: () => ({}),
    })
)
// The sibling services were moved by a parallel refactor and the controller's
// flat import paths no longer resolve; this spec only binds handlers, so the
// service tokens are inert stubs (same seam the nest-effect mock above uses).
vi.mock(
    '@/modules/service/services/preview-topology/preview-topology.service',
    () => ({
        PreviewTopologyService: class PreviewTopologyService {},
    })
)
vi.mock('../services/deployment-rule/deployment-rule.service', () => ({
    DeploymentRuleService: class DeploymentRuleService {},
}))
vi.mock('../services/environment-status/environment-status.service', () => ({
    EnvironmentStatusService: class EnvironmentStatusService {},
}))
vi.mock(
    '../services/environment-variable/environment-variable.service',
    () => ({
        EnvironmentVariableService: class EnvironmentVariableService {},
    })
)
vi.mock('../services/project/project.service', () => ({
    ProjectService: class ProjectService {},
}))
vi.mock('../services/variable-group/variable-group.service', () => ({
    VariableGroupService: class VariableGroupService {},
}))
vi.mock('../services/project-network.service', () => ({
    ProjectNetworkService: class ProjectNetworkService {},
}))

import { ProjectController } from './project.controller'

describe('ProjectController', () => {
    let controller: ProjectController

    beforeEach(() => {
        controller = new ProjectController()
    })

    it.each([
        ['list', () => controller.list()],
        ['findById', () => controller.findById()],
        ['create', () => controller.create()],
        ['update', () => controller.update()],
        ['delete', () => controller.delete()],
        ['getCollaborators', () => controller.getCollaborators()],
        ['inviteCollaborator', () => controller.inviteCollaborator()],
        ['updateCollaborator', () => controller.updateCollaborator()],
        ['removeCollaborator', () => controller.removeCollaborator()],
        ['transferOwnership', () => controller.transferOwnership()],
        ['listInvitations', () => controller.listInvitations()],
        ['revokeInvitation', () => controller.revokeInvitation()],
        ['previewInvitation', () => controller.previewInvitation()],
        ['acceptInvitation', () => controller.acceptInvitation()],
        ['transferPreview', () => controller.transferPreview()],
        ['getTransferOffer', () => controller.getTransferOffer()],
        ['acceptTransfer', () => controller.acceptTransfer()],
        ['declineTransfer', () => controller.declineTransfer()],
        ['cancelTransfer', () => controller.cancelTransfer()],
        ['archiveProject', () => controller.archiveProject()],
        ['restoreProject', () => controller.restoreProject()],
        ['listEnvironments', () => controller.listEnvironments()],
        ['getEnvironment', () => controller.getEnvironment()],
        ['createEnvironment', () => controller.createEnvironment()],
        ['updateEnvironment', () => controller.updateEnvironment()],
        ['deleteEnvironment', () => controller.deleteEnvironment()],
        ['cloneEnvironment', () => controller.cloneEnvironment()],
        [
            'listEnvironmentVariables',
            () => controller.listEnvironmentVariables(),
        ],
        [
            'createEnvironmentVariable',
            () => controller.createEnvironmentVariable(),
        ],
        [
            'updateEnvironmentVariable',
            () => controller.updateEnvironmentVariable(),
        ],
        [
            'deleteEnvironmentVariable',
            () => controller.deleteEnvironmentVariable(),
        ],
        [
            'resolveEnvironmentVariables',
            () => controller.resolveEnvironmentVariables(),
        ],
        [
            'listServiceEnvironmentLinks',
            () => controller.listServiceEnvironmentLinks(),
        ],
        [
            'upsertServiceEnvironmentLink',
            () => controller.upsertServiceEnvironmentLink(),
        ],
        ['getNetwork', () => controller.getNetwork()],
        ['updateNetwork', () => controller.updateNetwork()],
        ['listVariableTemplates', () => controller.listVariableTemplates()],
        ['getVariableTemplate', () => controller.getVariableTemplate()],
        ['createVariableTemplate', () => controller.createVariableTemplate()],
        ['updateVariableTemplate', () => controller.updateVariableTemplate()],
        ['deleteVariableTemplate', () => controller.deleteVariableTemplate()],
        ['getGeneralConfig', () => controller.getGeneralConfig()],
        ['updateGeneralConfig', () => controller.updateGeneralConfig()],
        ['getEnvironmentConfig', () => controller.getEnvironmentConfig()],
        ['updateEnvironmentConfig', () => controller.updateEnvironmentConfig()],
        ['getDeploymentConfig', () => controller.getDeploymentConfig()],
        ['updateDeploymentConfig', () => controller.updateDeploymentConfig()],
        ['getSecurityConfig', () => controller.getSecurityConfig()],
        ['updateSecurityConfig', () => controller.updateSecurityConfig()],
        ['getResourceConfig', () => controller.getResourceConfig()],
        ['updateResourceConfig', () => controller.updateResourceConfig()],
        ['getNotificationConfig', () => controller.getNotificationConfig()],
        [
            'updateNotificationConfig',
            () => controller.updateNotificationConfig(),
        ],
        ['getEnvironmentStatus', () => controller.getEnvironmentStatus()],
        [
            'getAllEnvironmentStatuses',
            () => controller.getAllEnvironmentStatuses(),
        ],
        [
            'refreshEnvironmentStatus',
            () => controller.refreshEnvironmentStatus(),
        ],
        ['streamQuery', () => controller.streamQuery()],
    ])('binds %s to a handler', (_name, build) => {
        const procedure = build() as unknown as { handler: unknown }
        expect(typeof procedure.handler).toBe('function')
    })
})
