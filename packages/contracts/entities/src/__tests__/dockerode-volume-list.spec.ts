import { describe, expect, it } from 'vitest'

import { dockerodeVolumeListResponseSchema } from '../entities/docker/dockerode/volumes.schema'

/**
 * Docker 29 answers with NULL `Labels`/`Options` for a volume that has neither. A strict record rejected every entry,
 * so the fleet Volumes page reported the section "not checked".
 */
describe('dockerodeVolumeListResponseSchema', () => {
    it('keeps a volume whose labels and options are null', () => {
        const parsed = dockerodeVolumeListResponseSchema.safeParse({
            Warnings: null,
            Volumes: [
                {
                    Name: 'deployer-storage',
                    Driver: 'local',
                    Labels: null,
                    Options: null,
                    Status: null,
                },
            ],
        })

        expect(parsed.success).toBe(true)
        if (parsed.success) {
            expect(parsed.data.Volumes[0]?.Labels).toEqual({})
            expect(parsed.data.Volumes[0]?.Options).toBeUndefined()
        }
    })
})
