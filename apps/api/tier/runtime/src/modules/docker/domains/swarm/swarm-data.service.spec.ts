import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import {
    SwarmDataService,
    nextSwarmDataName,
    repointServiceSpec,
    swarmDataBaseName,
} from './swarm-data.service'

const secretRow = (name: string) => ({
    ID: `id-${name}`,
    Version: { Index: 1 },
    CreatedAt: '2026-11-17T00:00:00Z',
    UpdatedAt: '2026-11-17T00:00:00Z',
    Spec: { Name: name, Labels: {} },
})

const serviceWithSecret = (name: string, secret: string) => ({
    ID: `svc-${name}`,
    Version: { Index: 3 },
    Spec: {
        Name: name,
        Labels: {},
        TaskTemplate: {
            ContainerSpec: {
                Secrets: [
                    { SecretName: secret, File: { Name: secret } },
                    { SecretID: 'id-other', SecretName: 'other' },
                ],
            },
        },
    },
})

describe('swarmDataBaseName / nextSwarmDataName', () => {
    it('strips a version suffix', () => {
        expect(swarmDataBaseName('api-token-v3')).toBe('api-token')
        expect(swarmDataBaseName('api-token')).toBe('api-token')
    })

    it('bumps past the highest existing version of the same base', () => {
        expect(nextSwarmDataName('api-token', ['api-token'])).toBe(
            'api-token-v1'
        )
        expect(
            nextSwarmDataName('api-token-v2', [
                'api-token',
                'api-token-v1',
                'api-token-v2',
            ])
        ).toBe('api-token-v3')
        // A same-prefix neighbour is not a version of this base.
        expect(nextSwarmDataName('api-token', ['api-token-other'])).toBe(
            'api-token-v1'
        )
    })
})

describe('repointServiceSpec', () => {
    it('repoints by name and drops the old id', () => {
        const { spec, changed } = repointServiceSpec(
            serviceWithSecret('web', 'api-token').Spec,
            'secret',
            { name: 'api-token' },
            'api-token-v1'
        )
        expect(changed).toBe(true)
        const container = (
            spec.TaskTemplate as { ContainerSpec: { Secrets: unknown[] } }
        ).ContainerSpec
        expect(container.Secrets).toEqual([
            { SecretName: 'api-token-v1', File: { Name: 'api-token' } },
            { SecretID: 'id-other', SecretName: 'other' },
        ])
    })

    it('leaves a spec that does not mount it untouched', () => {
        const { changed } = repointServiceSpec(
            serviceWithSecret('web', 'other-secret').Spec,
            'secret',
            { name: 'api-token' },
            'api-token-v1'
        )
        expect(changed).toBe(false)
    })
})

describe('SwarmDataService', () => {
    const engine = () => {
        const secrets = {
            list: vi.fn(() => Effect.succeed([secretRow('api-token')])),
            create: vi.fn((options: { name: string }) =>
                Effect.succeed(secretRow(options.name))
            ),
            remove: vi.fn(() => Effect.void),
        }
        // The fake engine applies an update, as a real one does: rotation decides
        // whether it may drop the old object by re-reading the services.
        let current = serviceWithSecret('web', 'api-token')
        const services = {
            list: vi.fn(() => Effect.succeed([current])),
            inspect: vi.fn(() => Effect.succeed(current)),
            update: vi.fn((...args: unknown[]) => {
                current = { ...current, Spec: args[2] } as typeof current
                return Effect.void
            }),
        }
        return {
            secrets,
            services,
            docker: {
                swarmSecrets: secrets,
                swarmConfigs: {
                    list: vi.fn(() => Effect.succeed([])),
                    create: vi.fn(),
                    remove: vi.fn(() => Effect.void),
                },
                swarmServices: services,
            } as never,
        }
    }

    it('rotates: creates a versioned object, repoints services, removes the old', async () => {
        const fake = engine()
        const service = new SwarmDataService.live()

        const result = await Effect.runPromise(
            service
                .rotate({
                    kind: 'secret',
                    name: 'api-token',
                    data: 'new-value',
                })
                .pipe(Effect.provideService(DockerEngine, fake.docker))
        )

        expect(result).toEqual({
            name: 'api-token-v1',
            updatedServices: ['web'],
            removedOld: true,
        })
        expect(fake.secrets.create).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'api-token-v1', data: 'new-value' })
        )
        expect(fake.services.update).toHaveBeenCalledWith(
            'web',
            3,
            expect.objectContaining({
                TaskTemplate: expect.objectContaining({
                    ContainerSpec: expect.objectContaining({
                        Secrets: expect.arrayContaining([
                            expect.objectContaining({
                                SecretName: 'api-token-v1',
                            }),
                        ]),
                    }),
                }),
            }),
            false
        )
        expect(fake.secrets.remove).toHaveBeenCalledWith('api-token')
    })

    it('mounts a secret on a live service and reports what is mounted', async () => {
        const fake = engine()
        const service = new SwarmDataService.live()

        const result = await Effect.runPromise(
            service
                .mount({
                    kind: 'secret',
                    serviceName: 'web',
                    name: 'db-password',
                    target: '/run/secrets/db',
                    mode: 0o400,
                })
                .pipe(Effect.provideService(DockerEngine, fake.docker))
        )

        expect(result.mounted).toEqual(['api-token', 'other', 'db-password'])
        const spec = fake.services.update.mock.calls[0]?.[2] as {
            TaskTemplate: { ContainerSpec: { Secrets: unknown[] } }
        }
        expect(spec.TaskTemplate.ContainerSpec.Secrets).toContainEqual({
            SecretName: 'db-password',
            File: { Name: '/run/secrets/db', Mode: 0o400 },
        })
    })

    it('unmounts by name', async () => {
        const fake = engine()
        const service = new SwarmDataService.live()

        const result = await Effect.runPromise(
            service
                .unmount({
                    kind: 'secret',
                    serviceName: 'web',
                    name: 'api-token',
                })
                .pipe(Effect.provideService(DockerEngine, fake.docker))
        )

        expect(result.mounted).toEqual(['other'])
    })
})
