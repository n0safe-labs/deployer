import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/orpc', () => ({ orpc: {}, orpcClient: {} }))
vi.mock('@/lib/query/use-mutation-toast', () => ({ useMutationToast: vi.fn() }))
vi.mock('@/lib/query/invalidation/invalidation', () => ({
    defineInvalidations: vi.fn(),
    wrapWithInvalidations: vi.fn(),
}))
vi.mock('../endpoints', () => ({ serviceConfigEndpoints: {} }))
vi.mock('../invalidations', () => ({ serviceConfigInvalidations: {} }))

import type { ServiceBuildOverview } from '@deployer/bff-contracts'

import { toBuildConfig, toSaveInput } from './build-hooks'

const overview: ServiceBuildOverview = {
    service: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'api',
        projectId: '22222222-2222-4222-8222-222222222222',
        type: 'application',
        providerId: 'github',
        builderId: 'manual',
        port: 3000,
        sourceUrl: 'https://github.com/acme/api',
        branch: 'main',
        image: null,
        providerConfig: null,
        builderConfig: null,
    },
    build: {
        rootDirectory: 'apps/api',
        dockerfilePath: 'Dockerfile',
        watchPaths: [],
        autoDeploy: true,
        buildArgs: {},
        startCommand: null,
        gracefulShutdownSeconds: null,
        timeoutMinutes: 15,
        buildCpu: 4,
        buildMemoryMiB: 2048,
    },
    triggers: [],
    notChecked: [],
    denied: [],
}

describe('build config draft helpers', () => {
    it('keeps saved build limits in the editable draft and save body', () => {
        const draft = toBuildConfig(overview)
        expect(draft.timeoutMinutes).toBe(15)
        expect(draft.buildCpu).toBe(4)
        expect(draft.buildMemoryMiB).toBe(2048)
        expect(toSaveInput(draft)).toMatchObject({
            timeoutMinutes: 15,
            buildCpu: 4,
            buildMemoryMiB: 2048,
        })
    })

    it('seeds defaults only when the service stored no limit', () => {
        const draft = toBuildConfig({
            ...overview,
            build: {
                ...overview.build,
                timeoutMinutes: null,
                buildCpu: null,
                buildMemoryMiB: null,
            },
        })
        expect(draft.timeoutMinutes).toBe(20)
        expect(draft.buildCpu).toBe(2)
        expect(draft.buildMemoryMiB).toBe(4096)
    })
})
