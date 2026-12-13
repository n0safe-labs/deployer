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
        accessSelf: () => ({}),
        defineResource: () => ({ can: () => requirement, require: () => ({}) }),
        DecisionLedger: {},
    }
})
vi.mock('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares', () => ({
    requireAuth: () => ({}),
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
