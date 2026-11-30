import { describe, expect, it } from 'vitest'

import { dockerodeContainerListSchema } from '../entities/docker/dockerode/containers.schema'

/**
 * Docker 29 reports `NetworkSettings.Networks.<name>.Aliases` as NULL for an endpoint with no aliases. A plain
 * `z.array` rejected the whole summary, so every container was dropped and the fleet list answered empty with 44
 * containers on the engine.
 */
describe('dockerodeContainerListSchema', () => {
    it('keeps a container whose network aliases are null', () => {
        const parsed = dockerodeContainerListSchema.safeParse({
            Id: 'abc',
            Names: ['/one'],
            Labels: {},
            NetworkSettings: {
                Networks: {
                    ingress: {
                        NetworkID: 'n',
                        IPAddress: '10.0.0.2',
                        Aliases: null,
                    },
                },
            },
        })

        expect(parsed.success).toBe(true)
        if (parsed.success) {
            expect(
                parsed.data.NetworkSettings?.Networks?.ingress?.Aliases
            ).toBeUndefined()
        }
    })
})
