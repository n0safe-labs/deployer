import { describe, expect, it } from 'vitest'

import {
    projectServiceUpdateInputSchema as serviceUpdateInputSchema,
    serviceCreateInputSchema,
} from '@deployer/bff-contracts'
import { serviceCreateInputSchema as projectCreateInputSchema } from '@deployer/project-contracts/modules/service/crud/create'

import { buildServiceCreate } from '../projects/projects.mappers'

/** A compose-path pod as the BFF accepts it on create/update. */
const sidecar = {
    name: 'redis-exporter',
    image: 'oliver006/redis_exporter:v1.62.0',
}
const configFile = {
    name: 'redis.conf',
    target: '/etc/redis/redis.conf',
    content: 'maxmemory 256mb\n',
}

const createBody = {
    groupId: '11111111-1111-4111-8111-111111111111',
    name: 'redis-pod',
    source: 'image' as const,
    image: 'redis:7-alpine',
    port: 6379,
}

describe('BFF service create input — pod', () => {
    it('accepts a primary image plus sidecars and config files', () => {
        const parsed = serviceCreateInputSchema.safeParse({
            ...createBody,
            sidecars: [sidecar],
            configFiles: [configFile],
        })
        expect(parsed.success).toBe(true)
    })

    it('bounds the sidecar list and refuses duplicate names/targets', () => {
        const many = Array.from({ length: 9 }, (_, index) => ({
            ...sidecar,
            name: `sidecar-${String(index)}`,
        }))
        expect(
            serviceCreateInputSchema.safeParse({
                ...createBody,
                sidecars: many,
            }).success
        ).toBe(false)

        expect(
            serviceCreateInputSchema.safeParse({
                ...createBody,
                sidecars: [sidecar, { ...sidecar }],
            }).success
        ).toBe(false)

        expect(
            serviceCreateInputSchema.safeParse({
                ...createBody,
                configFiles: [configFile, { ...configFile, name: 'copy.conf' }],
            }).success
        ).toBe(false)
    })

    it('refuses a sidecar without an image and a relative mount target', () => {
        expect(
            serviceCreateInputSchema.safeParse({
                ...createBody,
                sidecars: [{ ...sidecar, image: '' }],
            }).success
        ).toBe(false)

        expect(
            serviceCreateInputSchema.safeParse({
                ...createBody,
                configFiles: [{ ...configFile, target: 'etc/redis.conf' }],
            }).success
        ).toBe(false)
    })
})

describe('BFF service create — pod maps to the project tier', () => {
    it('produces a project create input the owner accepts', () => {
        const bff = serviceCreateInputSchema.parse({
            ...createBody,
            sidecars: [sidecar],
            configFiles: [configFile],
        })
        const { groupId: _groupId, ...fields } = bff
        const mapped = buildServiceCreate(createBody.groupId, fields)

        expect(mapped).toMatchObject({
            providerId: 'container-registry',
            builderId: 'compose',
            sidecars: [sidecar],
            configFiles: [configFile],
        })
        expect(configImage(mapped)).toBe('redis:7-alpine')
        expect(projectCreateInputSchema.safeParse(mapped).success).toBe(true)
    })
})

describe('BFF service create/update — file patches (FEAT-046)', () => {
    const patches = [
        { path: 'Dockerfile', content: 'FROM alpine:3.20\n' },
        { path: 'deploy/nginx.conf', content: 'server {}\n' },
    ]

    it('accepts the overlay and maps it to the project create input', () => {
        const bff = serviceCreateInputSchema.parse({
            ...createBody,
            patches,
        })
        const { groupId: _groupId, ...fields } = bff
        const mapped = buildServiceCreate(createBody.groupId, fields)

        expect(mapped.patches).toEqual(patches)
        expect(projectCreateInputSchema.safeParse(mapped).success).toBe(true)
    })

    it('uses the entity bounds on create and update', () => {
        expect(
            serviceCreateInputSchema.safeParse({
                ...createBody,
                patches: [{ path: '../escape', content: 'x' }],
            }).success
        ).toBe(false)
        expect(
            serviceCreateInputSchema.safeParse({
                ...createBody,
                patches: [
                    { path: 'big.txt', content: 'x'.repeat(256 * 1024 + 1) },
                ],
            }).success
        ).toBe(false)
        expect(
            serviceUpdateInputSchema.safeParse({ patches: [] }).success
        ).toBe(true)
        expect(
            serviceUpdateInputSchema.safeParse({ patches: null }).success
        ).toBe(true)
    })
})

const configImage = (
    input: ReturnType<typeof buildServiceCreate>
): string | null => {
    const config = input.providerConfig as Record<string, unknown> | null
    return typeof config?.image === 'string' ? config.image : null
}

describe('BFF service update input — pod', () => {
    it('replaces a list and accepts null to clear it', () => {
        expect(
            serviceUpdateInputSchema.safeParse({ sidecars: [sidecar] }).success
        ).toBe(true)
        expect(
            serviceUpdateInputSchema.safeParse({ sidecars: null }).success
        ).toBe(true)
        expect(
            serviceUpdateInputSchema.safeParse({ configFiles: [] }).success
        ).toBe(true)
    })

    it('applies the same rules to a patched list', () => {
        expect(
            serviceUpdateInputSchema.safeParse({
                sidecars: [{ ...sidecar, name: 'primary' }],
            }).success
        ).toBe(false)
    })
})
