import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProjectReadsPort } from '@/clients/service-clients.ports'

import { ProjectsReadService } from './projects-read.service'
import { ProjectsWriteService } from './projects-write.service'

const CONFIG = {
    defaultCpuLimit: '0.5',
    defaultMemoryLimit: '512MB',
    defaultStorageLimit: '10GB',
    maxServicesPerProject: 20,
} as const

/**
 * The project resource config is the project service's, exposed on the BFF. These cases pin
 * that the caller's id reaches the owner untouched and that the owner's answer comes back —
 * the BFF adds no quota rule of its own.
 */
function makeService() {
    const getResourceConfig = vi.fn(() => Effect.succeed(CONFIG))
    const updateResourceConfig = vi.fn(() =>
        Effect.succeed({ ...CONFIG, maxServicesPerProject: 50 })
    )
    const effect = { project: { getResourceConfig, updateResourceConfig } }
    const port = { effect } as unknown as ProjectReadsPort['Service']

    return {
        reads: provideTo(
            new ProjectsReadService.live(),
            (program) =>
                program.pipe(
                    Effect.provideService(ProjectReadsPort, port)
                ) as Effect.Effect<unknown, unknown, never>
        ),
        writes: provideTo(
            new ProjectsWriteService.live(),
            (program) =>
                program.pipe(
                    Effect.provideService(ProjectReadsPort, port)
                ) as Effect.Effect<unknown, unknown, never>
        ),
        getResourceConfig,
        updateResourceConfig,
    }
}

describe('ProjectsReadService.resourceConfig', () => {
    it('reads the named project and returns the owner answer', async () => {
        const { reads, getResourceConfig } = makeService()

        const answer = await Effect.runPromise(
            reads.resourceConfig('project-1')
        )

        expect(getResourceConfig).toHaveBeenCalledWith({
            params: { id: 'project-1' },
        })
        expect(answer).toEqual(CONFIG)
    })
})

describe('ProjectsWriteService.updateResourceConfig', () => {
    it('forwards the patch to the owner and returns the saved config', async () => {
        const { writes, updateResourceConfig } = makeService()

        const answer = await Effect.runPromise(
            writes.updateResourceConfig('project-1', {
                maxServicesPerProject: 50,
            })
        )

        expect(updateResourceConfig).toHaveBeenCalledWith({
            params: { id: 'project-1' },
            body: { maxServicesPerProject: 50 },
        })
        expect(answer.maxServicesPerProject).toBe(50)
    })
})
