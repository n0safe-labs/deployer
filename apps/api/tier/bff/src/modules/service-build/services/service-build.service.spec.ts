import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ProjectsWriteService } from '../../projects/services/projects-write.service'

import { ServiceBuildService } from './service-build.service'

describe('ServiceBuildService.save build resources', () => {
    it('writes timeout/CPU/memory into builderConfig.buildResources and merges with the stored value', async () => {
        const updateService = vi.fn(() =>
            Effect.succeed({ ok: true, message: null })
        )
        const findService = vi.fn(() =>
            Effect.succeed({
                builderConfig: {
                    buildResources: {
                        timeoutSeconds: 600,
                        cpuCores: 2,
                        memoryMiB: 1024,
                    },
                },
            })
        )
        const service = provideTo(new ServiceBuildService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(ProjectsWriteService, {
                    updateService,
                } as unknown as ProjectsWriteService['Service']),
                Effect.provideService(ScreenReadService, {
                    findService,
                } as unknown as ScreenReadService['Service'])
            )
        ) as unknown as {
            save: (
                serviceId: string,
                input: {
                    timeoutMinutes?: number
                    buildCpu?: number
                    buildMemoryMiB?: number
                }
            ) => Effect.Effect<{ saved: boolean }, unknown>
        }

        await Effect.runPromise(
            service.save('11111111-1111-4111-8111-111111111111', {
                timeoutMinutes: 15,
                buildCpu: 4,
                buildMemoryMiB: 4096,
            })
        )

        expect(updateService).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
            {
                builderConfig: {
                    buildResources: {
                        timeoutSeconds: 900,
                        cpuCores: 4,
                        memoryMiB: 4096,
                    },
                },
            }
        )
    })
})
