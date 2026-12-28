import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { RegistriesClientsPort } from '../registries.clients.port'

import { RegistriesService } from './registries.service'

const registry = {
    repositories: vi.fn(),
    tags: vi.fn(),
    manifest: vi.fn(),
    status: vi.fn(),
}

function makeService() {
    const bindEffect = vi.fn(() => ({ registry }))
    const service = provideTo(new RegistriesService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(RegistriesClientsPort, {
                bindEffect,
            } as never),
            Effect.provideService(ProjectReadsPort, {
                effect: {
                    service: {
                        crud: {
                            list: () => Effect.succeed({ data: [], meta: {} }),
                        },
                    },
                },
            } as never)
        )
    )
    return { service, bindEffect }
}

describe('the registry browser mapping', () => {
    it('maps an unsupported catalog to an explicit answer, not an empty list', async () => {
        registry.repositories.mockReturnValue(
            Effect.succeed({
                registryId: 'r1',
                host: 'ghcr.io',
                supported: false,
                reason: "The registry at 'ghcr.io' does not expose the Docker registry catalog ('/v2/_catalog' answered 404). Type a repository name below to list its tags.",
                repositories: [],
                nextCursor: null,
                scanned: 0,
                truncated: false,
            })
        )
        const { service, bindEffect } = makeService()

        const result = await Effect.runPromise(
            service.repositories('r1', { q: 'api' })
        )

        expect(bindEffect).toHaveBeenCalledWith('fleet', expect.anything())
        expect(registry.repositories).toHaveBeenCalledWith({
            query: { id: 'r1', q: 'api' },
        })
        expect(result).toMatchObject({
            registry: { id: 'r1', host: 'ghcr.io', kind: 'ghcr' },
            supported: false,
            repositories: [],
        })
        expect(result.reason).toContain('does not expose')
        expect(result.reason).toContain('Type a repository name')
    })

    it('derives the screen kind from the host and keeps the cursor', async () => {
        registry.repositories.mockReturnValue(
            Effect.succeed({
                registryId: 'r2',
                host: 'registry.gitlab.com',
                supported: true,
                reason: null,
                repositories: ['acme/api', 'acme/web'],
                nextCursor: 'acme/web',
                scanned: 42,
                truncated: true,
            })
        )
        const { service } = makeService()

        const result = await Effect.runPromise(
            service.repositories('r2', { cursor: 'acme/app', limit: 2 })
        )

        expect(result.registry.kind).toBe('gitlab')
        expect(result.repositories).toEqual(['acme/api', 'acme/web'])
        expect(result.nextCursor).toBe('acme/web')
        expect(result.scanned).toBe(42)
        expect(registry.repositories).toHaveBeenCalledWith({
            query: { id: 'r2', cursor: 'acme/app', limit: 2 },
        })
    })

    it('passes a tag page through with its registry reference', async () => {
        registry.tags.mockReturnValue(
            Effect.succeed({
                registryId: 'r1',
                host: 'quay.io',
                repository: 'acme/api',
                tags: [
                    {
                        name: 'v1',
                        digest: `sha256:${'a'.repeat(64)}`,
                        mediaType: 'application/vnd.oci.image.manifest.v1+json',
                        sizeBytes: 1234,
                        updatedAt: null,
                        resolved: true,
                    },
                ],
                nextCursor: null,
            })
        )
        const { service } = makeService()

        const result = await Effect.runPromise(
            service.tags('r1', { repository: 'acme/api' })
        )

        expect(result).toMatchObject({
            registry: { id: 'r1', host: 'quay.io', kind: 'quay' },
            repository: 'acme/api',
            nextCursor: null,
        })
        expect(result.tags[0]?.digest).toContain('sha256:')
        expect(result.tags[0]?.resolved).toBe(true)
    })

    it('passes a manifest through and adds the screen registry header', async () => {
        registry.manifest.mockReturnValue(
            Effect.succeed({
                registryId: 'r3',
                host: 'registry.example.com',
                repository: 'team/api',
                reference: 'v2',
                digest: `sha256:${'b'.repeat(64)}`,
                mediaType:
                    'application/vnd.docker.distribution.manifest.v2+json',
                sizeBytes: 2048,
                updatedAt: '2026-12-01T10:00:00.000Z',
                image: 'registry.example.com/team/api:v2',
            })
        )
        const { service } = makeService()

        const result = await Effect.runPromise(
            service.manifest('r3', {
                repository: 'team/api',
                reference: 'v2',
            })
        )

        expect(registry.manifest).toHaveBeenCalledWith({
            query: {
                id: 'r3',
                repository: 'team/api',
                reference: 'v2',
            },
        })
        expect(result).toMatchObject({
            registry: {
                id: 'r3',
                host: 'registry.example.com',
                kind: 'custom',
            },
            image: 'registry.example.com/team/api:v2',
            digest: `sha256:${'b'.repeat(64)}`,
        })
    })

    it('delegates the embedded registry status to runtime unchanged', async () => {
        const status = {
            phase: 'running',
            supported: true,
            configured: true,
            enabled: true,
            running: true,
            healthy: true,
            url: 'http://deployer-registry:5000',
            pullUrl: '127.0.0.1:5000',
            volumeName: 'deployer_registry_data',
            image: 'registry:2',
            username: 'deployer',
            service: {
                name: 'deployer-registry',
                id: 'svc-1',
                runningTasks: 1,
                desiredTasks: 1,
            },
            storage: { usedBytes: 1024, reason: null },
            daemonTrust: {
                trusted: true,
                host: '127.0.0.1:5000',
                reason: null,
            },
            reason: null,
            warnings: [],
            checkedAt: '2026-12-07T00:00:00.000Z',
        }
        registry.status.mockReturnValue(Effect.succeed(status))
        const { service, bindEffect } = makeService()

        const result = await Effect.runPromise(service.embeddedStatus())

        expect(bindEffect).toHaveBeenCalledWith('runtime', expect.anything())
        expect(result).toBe(status)
        expect(JSON.stringify(result)).not.toContain('password')
    })

    it('never puts a credential in a browser answer', async () => {
        registry.repositories.mockReturnValue(
            Effect.succeed({
                registryId: 'r1',
                host: 'ghcr.io',
                supported: true,
                reason: null,
                repositories: ['acme/api'],
                nextCursor: null,
                scanned: 1,
                truncated: false,
            })
        )
        const { service } = makeService()
        const result = await Effect.runPromise(service.repositories('r1', {}))
        expect(JSON.stringify(result)).not.toContain('password')
        expect(JSON.stringify(result)).not.toContain('token')
    })
})
