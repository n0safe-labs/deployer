import { describe, expect, it } from 'vitest'

import {
    toServiceBuildRun,
    toServiceBuildSettings,
    toServiceBuildTrigger,
} from './service-build.mappers'

import type { ServiceBuildDeploymentRow } from './service-build.mappers'

function deployment(
    over: Partial<ServiceBuildDeploymentRow> = {}
): ServiceBuildDeploymentRow {
    return {
        id: '1b6e6f4c-0000-4000-8000-000000000001',
        status: 'success',
        sourceType: 'github',
        sourceConfig: { commitSha: 'abc1234', branch: 'main' },
        triggeredBy: 'user-1',
        buildStartedAt: '2026-01-01T12:00:00.000Z',
        buildCompletedAt: '2026-01-01T12:01:00.000Z',
        deployStartedAt: '2026-01-01T12:01:00.000Z',
        deployCompletedAt: '2026-01-01T12:02:00.000Z',
        createdAt: '2026-01-01T11:59:00.000Z',
        ...over,
    }
}

describe('toServiceBuildRun', () => {
    it('uses the build phase for the duration when both ends exist', () => {
        const run = toServiceBuildRun(deployment())
        expect(run.durationMs).toBe(60_000)
        expect(run.startedAt).toBe('2026-01-01T12:00:00.000Z')
        expect(run.finishedAt).toBe('2026-01-01T12:01:00.000Z')
    })

    it('falls back to the whole deployment for a prebuilt image', () => {
        const run = toServiceBuildRun(
            deployment({
                buildStartedAt: null,
                buildCompletedAt: null,
            })
        )
        expect(run.durationMs).toBe(60_000)
        expect(run.startedAt).toBe('2026-01-01T12:01:00.000Z')
    })

    it('maps the deployment state onto the screen vocabulary', () => {
        expect(
            toServiceBuildRun(deployment({ status: 'building' })).status
        ).toBe('running')
        expect(
            toServiceBuildRun(deployment({ status: 'cancelled' })).status
        ).toBe('canceled')
    })

    it('keeps a missing end as null, never zero', () => {
        const run = toServiceBuildRun(
            deployment({ buildCompletedAt: null, deployCompletedAt: null })
        )
        expect(run.durationMs).toBeNull()
        expect(run.finishedAt).toBeNull()
    })
})

describe('toServiceBuildSettings', () => {
    it('reads the stored config and leaves unreported limits null', () => {
        const settings = toServiceBuildSettings({
            id: '1b6e6f4c-0000-4000-8000-000000000001',
            name: 'api',
            projectId: '1b6e6f4c-0000-4000-8000-000000000002',
            type: 'application',
            providerId: 'github',
            builderId: 'manual',
            port: 3000,
            providerConfig: {
                rootPath: 'apps/api',
                dockerfilePath: 'Dockerfile',
                watchPaths: ['src/**'],
                autoSyncEnabled: true,
            },
            builderConfig: {
                buildArgs: { NODE_ENV: 'production' },
                startCommand: 'bun run start',
                gracefulShutdownSeconds: 30,
            },
        })
        expect(settings.rootDirectory).toBe('apps/api')
        expect(settings.autoDeploy).toBe(true)
        expect(settings.buildArgs).toEqual({ NODE_ENV: 'production' })
        expect(settings.timeoutMinutes).toBeNull()
        expect(settings.buildCpu).toBeNull()
        expect(settings.buildMemoryMiB).toBeNull()
    })

    it('reads saved build resources from builderConfig.buildResources', () => {
        const settings = toServiceBuildSettings({
            id: '1b6e6f4c-0000-4000-8000-000000000001',
            name: 'api',
            projectId: '1b6e6f4c-0000-4000-8000-000000000002',
            type: 'application',
            providerId: 'github',
            builderId: 'manual',
            port: 3000,
            providerConfig: {},
            builderConfig: {
                buildResources: {
                    timeoutSeconds: 600,
                    cpuCores: 4,
                    memoryMiB: 2048,
                },
            },
        })
        expect(settings.timeoutMinutes).toBe(10)
        expect(settings.buildCpu).toBe(4)
        expect(settings.buildMemoryMiB).toBe(2048)
    })
})

describe('toServiceBuildTrigger', () => {
    it('maps the full rule, including path conditions and the PR action', () => {
        const trigger = toServiceBuildTrigger({
            id: '1b6e6f4c-0000-4000-8000-000000000003',
            name: 'PR preview',
            description: 'Preview every pull request',
            event: 'pull_request',
            action: 'preview',
            isActive: true,
            priority: 20,
            branchPattern: 'main',
            tagPattern: null,
            pathConditions: {
                include: ['apps/web/**'],
                exclude: ['docs/**'],
                requireAll: true,
            },
            customCondition: 'actor.role == "maintainer"',
            bypassCache: true,
        })

        expect(trigger).toEqual({
            id: '1b6e6f4c-0000-4000-8000-000000000003',
            name: 'PR preview',
            description: 'Preview every pull request',
            event: 'pull_request',
            action: 'preview',
            enabled: true,
            priority: 20,
            branchPattern: 'main',
            tagPattern: null,
            watchPaths: ['apps/web/**'],
            excludePaths: ['docs/**'],
            requireAllPaths: true,
            customCondition: 'actor.role == "maintainer"',
            bypassCache: true,
        })
    })

    it('reads an absent path condition as no restriction', () => {
        const trigger = toServiceBuildTrigger({
            id: '1b6e6f4c-0000-4000-8000-000000000004',
            name: 'Main',
            description: null,
            event: 'push',
            action: 'deploy',
            isActive: false,
            priority: 0,
            branchPattern: 'main',
            tagPattern: null,
            pathConditions: null,
            customCondition: null,
            bypassCache: false,
        })

        expect(trigger.watchPaths).toEqual([])
        expect(trigger.excludePaths).toEqual([])
        expect(trigger.requireAllPaths).toBe(false)
        expect(trigger.enabled).toBe(false)
    })
})
