import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GithubDeploymentRulesRepository } from '@deployer/shared/core/modules/git/github/repositories/github-deployment-rules.repository'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ProjectForbidden,
    ProjectInvalid,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { DeploymentRuleStore } from '../../repositories/deployment-rule.repository'
import { ProjectStore } from '../../repositories/project.repository'

import { DeploymentRuleServiceImpl } from './deployment-rule.service'

type Fn = ReturnType<typeof vi.fn>
type Fakes<T> = { [K in keyof T]: Fn }

const rule = {
    id: 'rule-1',
    projectId: 'proj-1',
    name: 'main only',
    description: null,
    priority: 10,
    isActive: true,
    event: 'push' as const,
    branchPattern: 'main',
    tagPattern: null,
    pathConditions: null,
    customCondition: null,
    action: 'deploy' as const,
    deploymentStrategy: null,
    customStrategyScript: null,
    bypassCache: false,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
}

const project = { id: 'proj-1', ownerId: 'user-1' }

describe('DeploymentRuleService', () => {
    let service: DeploymentRuleServiceImpl
    let rules: Fakes<typeof DeploymentRuleStore.live>
    let projects: Pick<
        Fakes<typeof ProjectStore.live>,
        'findById' | 'findCollaboratorByUserAndProject'
    >

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | DeploymentRuleStore
            | ProjectStore
            | DatabasePort
            | GithubDeploymentRulesRepository
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    DeploymentRuleStore,
                    rules as unknown as typeof DeploymentRuleStore.live
                ),
                Effect.provideService(
                    ProjectStore,
                    projects as unknown as typeof ProjectStore.live
                ),
                // Both are named only by the shapes' types; the store is faked here.
                Effect.provideService(DatabasePort, { db: {} as never }),
                Effect.provideService(
                    GithubDeploymentRulesRepository,
                    {} as never
                )
            )
        )

    beforeEach(() => {
        rules = {
            findByProject: vi.fn(() => Effect.succeed([rule])),
            findById: vi.fn(() => Effect.succeed(rule)),
            create: vi.fn(() => Effect.succeed(rule)),
            update: vi.fn(() => Effect.succeed(rule)),
            delete: vi.fn(() => Effect.succeed(true)),
        }
        projects = {
            findById: vi.fn(() => Effect.succeed(project)),
            findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
        }
        service = new DeploymentRuleServiceImpl()
    })

    it('lists the rules of a project the caller can read', async () => {
        await expect(run(service.list('proj-1', 'user-1'))).resolves.toEqual({
            rules: [rule],
        })
        expect(rules.findByProject).toHaveBeenCalledWith('proj-1')
    })

    it('refuses a caller who is neither owner nor collaborator', async () => {
        projects.findById.mockReturnValue(
            Effect.succeed({ ...project, ownerId: 'someone-else' })
        )

        await expect(
            run(service.list('proj-1', 'user-1'))
        ).rejects.toBeInstanceOf(ProjectForbidden)
        expect(rules.findByProject).not.toHaveBeenCalled()
    })

    it('creates a rule under the caller project', async () => {
        const input = {
            name: 'main only',
            event: 'push' as const,
            action: 'deploy' as const,
            branchPattern: 'main',
        }
        await run(service.create('proj-1', 'user-1', input))
        expect(rules.create).toHaveBeenCalledWith('proj-1', input)
    })

    it('rejects an invalid regex: pattern before writing', async () => {
        await expect(
            run(
                service.create('proj-1', 'user-1', {
                    name: 'bad',
                    event: 'push',
                    action: 'deploy',
                    branchPattern: 'regex:[',
                })
            )
        ).rejects.toBeInstanceOf(ProjectInvalid)
        expect(rules.create).not.toHaveBeenCalled()
    })

    it('refuses to update a rule that is not in the project', async () => {
        rules.update.mockReturnValue(Effect.succeed(null))

        await expect(
            run(service.update('proj-1', 'rule-404', 'user-1', { priority: 1 }))
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })

    it('refuses to delete a rule that is not in the project', async () => {
        rules.delete.mockReturnValue(Effect.succeed(false))

        await expect(
            run(service.delete('proj-1', 'rule-404', 'user-1'))
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })
})
