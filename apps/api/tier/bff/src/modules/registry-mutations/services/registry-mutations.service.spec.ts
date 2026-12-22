import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { RegistryMutationsClientsPort } from '../registry-mutations.clients.port'

import { RegistryMutationsService } from './registry-mutations.service'

const POLICY = {
    id: 'p1',
    organizationId: 'org-1',
    registryId: 'r1',
    repositoryPattern: 'acme/*',
    protectedTags: ['prod-*'],
    preventDelete: true,
    preventOverwrite: true,
    enabled: false,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
} as const

const OPERATION = {
    id: 'op-1',
    organizationId: 'org-1',
    registryId: 'r1',
    host: 'registry.test',
    repository: 'acme/api',
    sourceReference: 'v1',
    tag: 'v1',
    digest: null,
    resolvedDigest: `sha256:${'a'.repeat(64)}`,
    mediaType: 'application/vnd.oci.image.manifest.v1+json',
    schemaMediaType: 'application/vnd.oci.image.manifest.v1+json',
    action: 'delete_tag',
    targetHost: null,
    targetRegistryId: null,
    targetRepository: null,
    targetTag: null,
    targetReference: null,
    status: 'refused',
    idempotencyKey: 'key-1',
    requestHash: 'b'.repeat(64),
    actorId: 'u1',
    dependency: 'registry-tag-policy',
    refusalCode: 'protected_tag',
    detail: 'protected by policy',
    error: null,
    retryAfterSeconds: null,
    referrersChecked: false,
    hasReferrers: false,
    immutable: false,
    protected: true,
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
    createdAt: '2026-12-16T00:00:00.000Z',
} as const

function makeService() {
    const mutations = {
        listTags: vi.fn(() =>
            Effect.succeed({
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                tags: [],
                nextCursor: null,
            })
        ),
        listManifests: vi.fn(() =>
            Effect.succeed({
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                manifests: [],
                nextCursor: null,
            })
        ),
        getManifest: vi.fn(() =>
            Effect.succeed({
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                reference: 'v1',
                digest: 'sha256:' + 'a'.repeat(64),
                contentType: 'application/vnd.oci.image.manifest.v1+json',
                mediaType: 'application/vnd.oci.image.manifest.v1+json',
                schemaMediaType: 'application/vnd.oci.image.manifest.v1+json',
                sizeBytes: 1,
                updatedAt: null,
                rawBase64: '',
                document: {},
            })
        ),
        deleteTag: vi.fn(() => Effect.succeed(OPERATION)),
        deleteManifest: vi.fn(() => Effect.succeed(OPERATION)),
        retag: vi.fn(() => Effect.succeed(OPERATION)),
        copy: vi.fn(() => Effect.succeed(OPERATION)),
        listOperations: vi.fn(() =>
            Effect.succeed({ operations: [OPERATION], limit: 50 })
        ),
        getOperation: vi.fn(() => Effect.succeed(OPERATION)),
        listPolicies: vi.fn(() => Effect.succeed({ policies: [] })),
        createPolicy: vi.fn(() => Effect.succeed(POLICY)),
        updatePolicy: vi.fn(() => Effect.succeed(POLICY)),
        deletePolicy: vi.fn(() => Effect.succeed({ success: true })),
    }
    const effectFor = vi.fn(() => mutations)
    const service = provideTo(new RegistryMutationsService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(RegistryMutationsClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, mutations }
}

describe('BFF registry mutations forwarding', () => {
    it('forwards listTags and mutations to fleet through effectFor with the exact input', async () => {
        const { service, effectFor, mutations } = makeService()
        const tags = await Effect.runPromise(
            service.listTags({ id: 'r1', repository: 'acme/api', limit: 10 })
        )
        expect(tags.repository).toBe('acme/api')
        expect(effectFor).toHaveBeenCalledWith('fleet', expect.anything())
        expect(mutations.listTags).toHaveBeenCalledWith({
            query: { id: 'r1', repository: 'acme/api', limit: 10 },
        })
        const refused = await Effect.runPromise(
            service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'key-1',
            })
        )
        expect(refused).toBe(OPERATION)
        expect(refused.status).toBe('refused')
        expect(refused.refusalCode).toBe('protected_tag')
        expect(mutations.deleteTag).toHaveBeenCalledWith({
            registryId: 'r1',
            repository: 'acme/api',
            tag: 'v1',
            idempotencyKey: 'key-1',
        })
        expect(JSON.stringify(refused)).not.toContain('password')
        expect(JSON.stringify(refused)).not.toContain('token')
    })

    it('forwards operation ledger, policy CRUD and manifest reads', async () => {
        const { service, mutations } = makeService()
        await Effect.runPromise(
            service.listOperations({
                registryId: 'r1',
                status: 'refused',
                limit: 25,
            })
        )
        expect(mutations.listOperations).toHaveBeenCalledWith({
            query: { registryId: 'r1', status: 'refused', limit: 25 },
        })
        await Effect.runPromise(service.getOperation('op-1'))
        expect(mutations.getOperation).toHaveBeenCalledWith({
            params: { id: 'op-1' },
        })
        await Effect.runPromise(service.updatePolicy('p1', { enabled: false }))
        expect(mutations.updatePolicy).toHaveBeenCalledWith({
            params: { id: 'p1' },
            body: { enabled: false },
        })
        await Effect.runPromise(service.deletePolicy('p1'))
        expect(mutations.deletePolicy).toHaveBeenCalledWith({
            params: { id: 'p1' },
        })
        await Effect.runPromise(
            service.getManifest({
                id: 'r1',
                repository: 'acme/api',
                reference: 'v1',
            })
        )
        expect(mutations.getManifest).toHaveBeenCalledWith({
            query: {
                id: 'r1',
                repository: 'acme/api',
                reference: 'v1',
            },
        })
    })
})
