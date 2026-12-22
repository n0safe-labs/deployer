import { createHash } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import type {
    RegistryMutationOperationRow,
    RegistryTagPolicyRow,
} from '@deployer/schema/global/fleet/registry-mutations'
import {
    DEFAULT_ORGANIZATION_ID,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RegistryMutationConflict,
    RegistryMutationForbidden,
    RegistryMutationLedgerUnavailable,
} from '../registry-mutations.errors'
import { RegistryMutationCredentialsPort } from '../registry-mutations.ports'
import { RegistryMutationStore } from '../repositories/registry-mutations.repository'

import { RegistryMutationsService } from './registry-mutations.service'

const MEDIA = 'application/vnd.oci.image.manifest.v1+json'
const INDEX_MEDIA = 'application/vnd.oci.image.index.v1+json'
const CONFIG = `sha256:${'c'.repeat(64)}`
const LAYER = `sha256:${'d'.repeat(64)}`

function digestOf(bytes: Uint8Array): string {
    return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function manifestBytes(annotations: Record<string, string> = {}): Uint8Array {
    return Buffer.from(
        JSON.stringify({
            schemaVersion: 2,
            mediaType: MEDIA,
            config: {
                mediaType: 'application/vnd.oci.image.config.v1+json',
                size: 12,
                digest: CONFIG,
            },
            layers: [
                {
                    mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip',
                    size: 34,
                    digest: LAYER,
                },
            ],
            annotations,
        }),
        'utf8'
    )
}

type StoredManifest = {
    readonly bytes: Buffer
    readonly digest: string
    readonly mediaType: string
}

type RepositoryState = {
    readonly tags: Map<string, string>
    readonly manifests: Map<string, StoredManifest>
    readonly blobs: Set<string>
}

class FakeRegistry {
    readonly repos = new Map<string, RepositoryState>()
    readonly referrers = new Map<
        string,
        { digest: string; mediaType: string; artifactType: string }[]
    >()
    readonly deleted: string[] = []
    readonly puts: {
        repo: string
        tag: string
        contentType: string | null
        body: string
        digest: string
    }[] = []
    deleteStatus: number | null = null
    deleteHeaders: Record<string, string> = {}
    referrersUnsupported = false
    digestHeaderOverride: string | null = null
    fetchError: Error | null = null
    putHeaderMismatch = false
    readonly fetchImpl = vi.fn(
        (input: string | URL, init?: RequestInit): Promise<Response> =>
            Promise.resolve().then(() => {
                if (this.fetchError !== null) throw this.fetchError
                const url = new URL(input.toString())
                const path = decodeURIComponent(url.pathname)
                const method = (init?.method ?? 'GET').toUpperCase()
                if (path.endsWith('/tags/list')) {
                    const repo = path.slice(4, -'/tags/list'.length)
                    const state = this.repo(repo)
                    const tags = [...state.tags.keys()].sort()
                    const n = Number(url.searchParams.get('n') ?? '100')
                    const last = url.searchParams.get('last')
                    const after =
                        last === null ? tags : tags.filter((tag) => tag > last)
                    const page = after.slice(0, Math.min(100, Math.max(1, n)))
                    const hasMore = after.length > page.length
                    return new Response(
                        JSON.stringify({
                            name: repo,
                            tags: page,
                        }),
                        {
                            status: 200,
                            headers: {
                                'content-type': 'application/json',
                                ...(hasMore
                                    ? {
                                          link: `<http://registry.test/v2/${repo}/tags/list?n=${String(page.length)}&last=${encodeURIComponent(page.at(-1) ?? '')}>; rel="next"`,
                                      }
                                    : {}),
                            },
                        }
                    )
                }
                const referrersMatch = /^\/v2\/(.+)\/referrers\/([^/]+)$/.exec(
                    path
                )
                if (referrersMatch !== null && method === 'GET') {
                    if (this.referrersUnsupported) {
                        return new Response(null, { status: 404 })
                    }
                    const repo = referrersMatch[1] ?? ''
                    const digest = referrersMatch[2] ?? ''
                    return new Response(
                        JSON.stringify({
                            schemaVersion: 2,
                            mediaType: INDEX_MEDIA,
                            manifests:
                                this.referrers.get(`${repo}@${digest}`) ?? [],
                        }),
                        {
                            status: 200,
                            headers: {
                                'content-type': 'application/json',
                            },
                        }
                    )
                }
                const blobMatch = /^\/v2\/(.+)\/blobs\/([^/]+)$/.exec(path)
                if (blobMatch !== null) {
                    const repo = blobMatch[1] ?? ''
                    const digest = blobMatch[2] ?? ''
                    return new Response(null, {
                        status: this.repo(repo).blobs.has(digest) ? 200 : 404,
                    })
                }
                const manifestMatch = /^\/v2\/(.+)\/manifests\/([^/]+)$/.exec(
                    path
                )
                if (manifestMatch !== null) {
                    const repo = manifestMatch[1] ?? ''
                    const reference = manifestMatch[2] ?? ''
                    const state = this.repo(repo)
                    if (method === 'PUT') {
                        const body = Buffer.from(init?.body as Uint8Array)
                        const digest = digestOf(body)
                        const contentType = new Headers(init?.headers).get(
                            'content-type'
                        )
                        this.puts.push({
                            repo,
                            tag: reference,
                            contentType,
                            body: body.toString('utf8'),
                            digest,
                        })
                        state.manifests.set(digest, {
                            bytes: body,
                            digest,
                            mediaType: contentType ?? MEDIA,
                        })
                        state.tags.set(reference, digest)
                        return new Response(null, {
                            status: 201,
                            headers: {
                                'docker-content-digest': this.putHeaderMismatch
                                    ? `sha256:${'f'.repeat(64)}`
                                    : digest,
                            },
                        })
                    }
                    if (method === 'DELETE') {
                        if (this.deleteStatus !== null) {
                            return new Response(null, {
                                status: this.deleteStatus,
                                headers: this.deleteHeaders,
                            })
                        }
                        const stored = state.manifests.get(reference)
                        if (stored === undefined) {
                            return new Response(null, { status: 404 })
                        }
                        state.manifests.delete(reference)
                        for (const [tag, digest] of state.tags) {
                            if (digest === reference) state.tags.delete(tag)
                        }
                        this.deleted.push(`${repo}@${reference}`)
                        return new Response(null, { status: 202 })
                    }
                    const resolvedDigest = state.tags.has(reference)
                        ? state.tags.get(reference)
                        : reference
                    const stored =
                        resolvedDigest === undefined
                            ? undefined
                            : state.manifests.get(resolvedDigest)
                    if (stored === undefined) {
                        return new Response(null, { status: 404 })
                    }
                    const digestHeader =
                        this.digestHeaderOverride ?? stored.digest
                    if (method === 'HEAD') {
                        return new Response(null, {
                            status: 200,
                            headers: {
                                'content-type': stored.mediaType,
                                'content-length': String(
                                    stored.bytes.byteLength
                                ),
                                'docker-content-digest': digestHeader,
                            },
                        })
                    }
                    return new Response(stored.bytes, {
                        status: 200,
                        headers: {
                            'content-type': stored.mediaType,
                            'content-length': String(stored.bytes.byteLength),
                            'docker-content-digest': digestHeader,
                            'last-modified': '2026-12-16T00:00:00.000Z',
                        },
                    })
                }
                return new Response(null, { status: 404 })
            })
    )

    repo(name: string): RepositoryState {
        const existing = this.repos.get(name)
        if (existing !== undefined) return existing
        const created: RepositoryState = {
            tags: new Map(),
            manifests: new Map(),
            blobs: new Set(),
        }
        this.repos.set(name, created)
        return created
    }

    addTag(
        repo: string,
        tag: string,
        options: {
            readonly annotations?: Record<string, string>
            readonly blobs?: boolean
        } = {}
    ): StoredManifest {
        const bytes = manifestBytes(options.annotations)
        const digest = digestOf(bytes)
        const state = this.repo(repo)
        state.manifests.set(digest, {
            bytes: Buffer.from(bytes),
            digest,
            mediaType: MEDIA,
        })
        state.tags.set(tag, digest)
        if (options.blobs !== false) {
            state.blobs.add(CONFIG)
            state.blobs.add(LAYER)
        }
        return {
            bytes: Buffer.from(bytes),
            digest,
            mediaType: MEDIA,
        }
    }

    addBlobs(repo: string, digests: readonly string[]): void {
        const state = this.repo(repo)
        for (const digest of digests) state.blobs.add(digest)
    }

    addReferrer(repo: string, digest: string, referrerDigest: string): void {
        const key = `${repo}@${digest}`
        const list = this.referrers.get(key) ?? []
        list.push({
            digest: referrerDigest,
            mediaType: MEDIA,
            artifactType: 'application/vnd.example.sbom',
        })
        this.referrers.set(key, list)
    }
}

type StoreOptions = {
    readonly insertFail?: boolean
    readonly updateFail?: boolean
}

function makeStore(options: StoreOptions = {}) {
    let operationCounter = 0
    let policyCounter = 0
    const operations = new Map<string, RegistryMutationOperationRow>()
    const policies: RegistryTagPolicyRow[] = []
    const store = {
        insertOperation: vi.fn(
            (
                values: Record<string, unknown>
            ): Effect.Effect<RegistryMutationOperationRow, Error> => {
                if (options.insertFail === true) {
                    return Effect.fail(new Error('insert failed'))
                }
                operationCounter += 1
                const now = new Date('2026-12-16T00:00:00Z')
                const row = {
                    id: `op-${String(operationCounter)}`,
                    organizationId: values.organizationId,
                    registryId: values.registryId,
                    host: values.host,
                    repository: values.repository,
                    sourceReference: values.sourceReference ?? null,
                    tag: values.tag ?? null,
                    digest: values.digest ?? null,
                    resolvedDigest: null,
                    mediaType: null,
                    schemaMediaType: null,
                    action: values.action,
                    targetHost: values.targetHost ?? null,
                    targetRegistryId: values.targetRegistryId ?? null,
                    targetRepository: values.targetRepository ?? null,
                    targetTag: values.targetTag ?? null,
                    targetReference: values.targetReference ?? null,
                    status: 'pending',
                    idempotencyKey: values.idempotencyKey,
                    requestHash: values.requestHash,
                    actorId: values.actorId,
                    dependency: null,
                    refusalCode: null,
                    detail: null,
                    error: null,
                    retryAfterSeconds: null,
                    referrersChecked: false,
                    hasReferrers: false,
                    immutable: false,
                    protected: false,
                    startedAt: now,
                    finishedAt: null,
                    createdAt: now,
                } as RegistryMutationOperationRow
                operations.set(row.id, row)
                return Effect.succeed(row)
            }
        ),
        findOperationById: vi.fn((organizationId: string, id: string) => {
            const row = operations.get(id)
            return Effect.succeed(
                row?.organizationId === organizationId ? row : null
            )
        }),
        findOperationByIdempotency: vi.fn(
            (
                organizationId: string,
                registryId: string,
                action: string,
                idempotencyKey: string
            ) =>
                Effect.succeed(
                    [...operations.values()].find(
                        (row) =>
                            row.organizationId === organizationId &&
                            row.registryId === registryId &&
                            row.action === action &&
                            row.idempotencyKey === idempotencyKey
                    ) ?? null
                )
        ),
        updateOperation: vi.fn(
            (
                organizationId: string,
                id: string,
                patch: Record<string, unknown>
            ) => {
                if (options.updateFail === true) {
                    return Effect.fail(new Error('update failed'))
                }
                const current = operations.get(id)
                if (current?.organizationId !== organizationId) {
                    return Effect.succeed(null)
                }
                const next = {
                    ...current,
                    ...patch,
                }
                operations.set(id, next)
                return Effect.succeed(next)
            }
        ),
        listOperations: vi.fn(
            (filter: {
                readonly organizationId: string
                readonly registryId?: string
                readonly repository?: string
                readonly status?: string
                readonly action?: string
                readonly limit: number
            }) =>
                Effect.succeed(
                    [...operations.values()]
                        .filter(
                            (row) =>
                                row.organizationId === filter.organizationId &&
                                (filter.registryId === undefined ||
                                    row.registryId === filter.registryId) &&
                                (filter.repository === undefined ||
                                    row.repository === filter.repository) &&
                                (filter.status === undefined ||
                                    row.status === filter.status) &&
                                (filter.action === undefined ||
                                    row.action === filter.action)
                        )
                        .slice(0, filter.limit)
                )
        ),
        listPolicies: vi.fn((organizationId: string, registryId?: string) =>
            Effect.succeed(
                policies.filter(
                    (row) =>
                        row.organizationId === organizationId &&
                        (registryId === undefined ||
                            row.registryId === registryId)
                )
            )
        ),
        findPolicyById: vi.fn((organizationId: string, id: string) =>
            Effect.succeed(
                policies.find(
                    (row) =>
                        row.organizationId === organizationId && row.id === id
                ) ?? null
            )
        ),
        findPolicyByUnique: vi.fn(
            (
                organizationId: string,
                registryId: string,
                repositoryPattern: string
            ) =>
                Effect.succeed(
                    policies.find(
                        (row) =>
                            row.organizationId === organizationId &&
                            row.registryId === registryId &&
                            row.repositoryPattern === repositoryPattern
                    ) ?? null
                )
        ),
        createPolicy: vi.fn((values: Record<string, unknown>) => {
            policyCounter += 1
            const now = new Date('2026-12-16T00:00:00Z')
            const row = {
                id: `policy-${String(policyCounter)}`,
                organizationId: values.organizationId,
                registryId: values.registryId,
                repositoryPattern: values.repositoryPattern,
                protectedTags: values.protectedTags,
                preventDelete: values.preventDelete ?? true,
                preventOverwrite: values.preventOverwrite ?? true,
                enabled: values.enabled ?? true,
                createdBy: values.createdBy,
                updatedBy: values.updatedBy,
                createdAt: now,
                updatedAt: now,
            } as RegistryTagPolicyRow
            policies.push(row)
            return Effect.succeed(row)
        }),
        updatePolicy: vi.fn(
            (
                organizationId: string,
                id: string,
                patch: Record<string, unknown>
            ) => {
                const index = policies.findIndex(
                    (row) =>
                        row.organizationId === organizationId && row.id === id
                )
                if (index === -1) return Effect.succeed(null)
                const next = {
                    ...policies[index],
                    ...patch,
                } as RegistryTagPolicyRow
                policies[index] = next
                return Effect.succeed(next)
            }
        ),
        deletePolicy: vi.fn((organizationId: string, id: string) => {
            const index = policies.findIndex(
                (row) => row.organizationId === organizationId && row.id === id
            )
            if (index === -1) return Effect.succeed(0)
            policies.splice(index, 1)
            return Effect.succeed(1)
        }),
    }
    return { store, operations, policies }
}

const REGISTRY_ROWS = new Map([
    [
        'r1',
        {
            id: 'r1',
            host: 'registry.test',
            username: 'robot',
            password: 's3cret-token',
            isActive: true,
        },
    ],
    [
        'r2',
        {
            id: 'r2',
            host: 'registry2.test',
            username: 'robot2',
            password: 'target-secret',
            isActive: true,
        },
    ],
    [
        'r-disabled',
        {
            id: 'r-disabled',
            host: 'disabled.test',
            username: 'robot',
            password: '',
            isActive: false,
        },
    ],
])

function makeService(
    registry: FakeRegistry,
    options: StoreOptions = {},
    actorRole = 'operator'
) {
    const service = new RegistryMutationsService.live(
        registry.fetchImpl as unknown as typeof fetch
    )
    const { store, operations, policies } = makeStore(options)
    const credentials = {
        findById: (id: string) => Effect.succeed(REGISTRY_ROWS.get(id) ?? null),
    }
    const run = <A, E, R>(
        effect: Effect.Effect<A, E, R>,
        organizationId = 'org-1',
        actor = Actor.user('u1', actorRole, 's1')
    ): Promise<A> =>
        runWithTenant(organizationId, () => {
            const wrapped = effect.pipe(
                Effect.provideService(RegistryMutationStore, store as never),
                Effect.provideService(
                    RegistryMutationCredentialsPort,
                    credentials as never
                ),
                Effect.provideService(CurrentActor, actor)
            )
            return Effect.runPromise(wrapped as never)
        })
    return { service, store, operations, policies, run, credentials }
}

describe('RegistryMutationsService reads', () => {
    it('lists tags/manifests and returns a manifest document without secrets', async () => {
        const registry = new FakeRegistry()
        const stored = registry.addTag('acme/api', 'v1')
        registry.addTag('acme/api', 'latest')
        const { service, run } = makeService(registry)
        const tags = await run(
            service.listTags({ id: 'r1', repository: 'acme/api' })
        )
        expect(tags.repository).toBe('acme/api')
        expect(tags.tags.map((tag) => tag.name)).toContain('v1')
        expect(tags.tags.find((tag) => tag.name === 'v1')).toMatchObject({
            digest: stored.digest,
            mediaType: MEDIA,
            resolved: true,
        })
        const manifests = await run(
            service.listManifests({ id: 'r1', repository: 'acme/api' })
        )
        expect(manifests.manifests).toHaveLength(1)
        expect(manifests.manifests[0]?.tags.sort()).toEqual(['latest', 'v1'])
        const manifest = await run(
            service.getManifest({
                id: 'r1',
                repository: 'acme/api',
                reference: 'v1',
            })
        )
        expect(manifest.digest).toBe(stored.digest)
        expect(manifest.mediaType).toBe(MEDIA)
        expect(manifest.schemaMediaType).toBe(MEDIA)
        expect(Buffer.from(manifest.rawBase64, 'base64').toString('utf8')).toBe(
            stored.bytes.toString('utf8')
        )
        expect(JSON.stringify(manifest)).not.toContain('s3cret-token')
    })
})

describe('RegistryMutationsService mutations', () => {
    it('deletes a tag by resolving its digest and persists succeeded; idempotent retry does not call the registry twice', async () => {
        const registry = new FakeRegistry()
        const stored = registry.addTag('acme/api', 'v1')
        const { service, run, operations } = makeService(registry)
        const input = {
            registryId: 'r1',
            repository: 'acme/api',
            tag: 'v1',
            idempotencyKey: 'key-1',
        }
        const first = await run(service.deleteTag(input))
        expect(first.status).toBe('succeeded')
        expect(first.resolvedDigest).toBe(stored.digest)
        expect(first.mediaType).toBe(MEDIA)
        expect(first.schemaMediaType).toBe(MEDIA)
        expect(registry.deleted).toEqual([`acme/api@${stored.digest}`])
        expect(operations.size).toBe(1)
        const calls = registry.fetchImpl.mock.calls.length
        const retry = await run(service.deleteTag(input))
        expect(retry).toEqual(first)
        expect(registry.fetchImpl.mock.calls.length).toBe(calls)
        expect(operations.size).toBe(1)
    })

    it('deletes a manifest by digest with explicit shared-tag acknowledgement and persists the operation', async () => {
        const registry = new FakeRegistry()
        const stored = registry.addTag('acme/api', 'v1')
        registry.repo('acme/api').tags.set('alias', stored.digest)
        const { service, run, operations } = makeService(registry)
        const result = await run(
            service.deleteManifest({
                registryId: 'r1',
                repository: 'acme/api',
                digest: stored.digest,
                acknowledgeSharedTags: true,
                idempotencyKey: 'manifest-delete',
            })
        )
        expect(result.status).toBe('succeeded')
        expect(result.resolvedDigest).toBe(stored.digest)
        expect(result.detail).toContain('alias')
        expect(registry.deleted).toEqual([`acme/api@${stored.digest}`])
        expect(operations.size).toBe(1)
    })

    it('refuses the same idempotency key with a different payload as a conflict without calling the registry', async () => {
        const registry = new FakeRegistry()
        registry.addTag('acme/api', 'v1')
        const { service, run } = makeService(registry)
        await run(
            service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'same-key',
            })
        )
        const calls = registry.fetchImpl.mock.calls.length
        await expect(
            run(
                service.deleteTag({
                    registryId: 'r1',
                    repository: 'acme/api',
                    tag: 'v1',
                    expectedDigest: `sha256:${'9'.repeat(64)}`,
                    idempotencyKey: 'same-key',
                })
            )
        ).rejects.toBeInstanceOf(RegistryMutationConflict)
        expect(registry.fetchImpl.mock.calls.length).toBe(calls)
    })

    it('enforces protected-tag policies before any upstream call and persists the refusal', async () => {
        const registry = new FakeRegistry()
        registry.addTag('acme/api', 'prod-1')
        const { service, run, policies, operations } = makeService(registry)
        await run(
            service.createPolicy({
                registryId: 'r1',
                repositoryPattern: 'acme/*',
                protectedTags: ['prod-*'],
                preventDelete: true,
                preventOverwrite: true,
            })
        )
        expect(policies).toHaveLength(1)
        const refused = await run(
            service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'prod-1',
                idempotencyKey: 'protected-delete',
            })
        )
        expect(registry.fetchImpl).not.toHaveBeenCalled()
        expect(refused.status).toBe('refused')
        expect(refused.refusalCode).toBe('protected_tag')
        expect(refused.protected).toBe(true)
        expect(refused.dependency).toBe('registry-tag-policy')
        expect(refused.detail).toContain('prod-1')
        expect(refused.detail).toContain('acme/api')
        expect(refused.detail).toContain(policies[0]?.id ?? '')
        expect(operations.size).toBe(1)
        expect([...operations.values()][0]?.status).toBe('refused')
        const overwrite = await run(
            service.retag({
                registryId: 'r1',
                repository: 'acme/api',
                sourceReference: 'prod-1',
                targetTag: 'prod-2',
                idempotencyKey: 'protected-overwrite',
            })
        )
        expect(overwrite.status).toBe('refused')
        expect(overwrite.refusalCode).toBe('protected_tag')
        expect(overwrite.protected).toBe(true)
        expect(registry.fetchImpl).not.toHaveBeenCalled()
    })

    it('refuses deleting a tag when other tags share the digest or referrers exist', async () => {
        const registry = new FakeRegistry()
        const stored = registry.addTag('acme/api', 'v1')
        registry.repo('acme/api').tags.set('shared', stored.digest)
        registry.addReferrer(
            'acme/api',
            stored.digest,
            `sha256:${'e'.repeat(64)}`
        )
        const { service, run } = makeService(registry)
        const shared = await run(
            service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'shared-tags',
            })
        )
        expect(shared.status).toBe('refused')
        expect(shared.refusalCode).toBe('other_tags_share_digest')
        expect(shared.detail).toContain('shared')
        expect(shared.detail).toContain('Manual path')
        expect(registry.deleted).toEqual([])

        const separate = new FakeRegistry()
        const solo = separate.addTag('acme/api', 'v1')
        separate.addReferrer(
            'acme/api',
            solo.digest,
            `sha256:${'f'.repeat(64)}`
        )
        const second = makeService(separate)
        const withReferrers = await second.run(
            second.service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'referrers',
            })
        )
        expect(withReferrers.status).toBe('refused')
        expect(withReferrers.refusalCode).toBe('referrers_present')
        expect(withReferrers.hasReferrers).toBe(true)
        expect(withReferrers.referrersChecked).toBe(true)
        expect(withReferrers.detail).toContain('referrers')
        expect(separate.deleted).toEqual([])
        expect(separate.puts).toEqual([])
    })

    it('refuses digest mismatch and maps registry 405 immutability/rate limit to persisted refusals/failures', async () => {
        const mismatchRegistry = new FakeRegistry()
        mismatchRegistry.addTag('acme/api', 'v1')
        mismatchRegistry.digestHeaderOverride = `sha256:${'0'.repeat(64)}`
        const mismatch = makeService(mismatchRegistry)
        const refused = await mismatch.run(
            mismatch.service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'digest-mismatch',
            })
        )
        expect(refused.status).toBe('refused')
        expect(refused.refusalCode).toBe('digest_mismatch')
        expect(mismatchRegistry.deleted).toEqual([])

        const immutableRegistry = new FakeRegistry()
        const immutableTag = immutableRegistry.addTag('acme/api', 'v1')
        immutableRegistry.deleteStatus = 405
        const immutable = makeService(immutableRegistry)
        const immutableResult = await immutable.run(
            immutable.service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'immutable',
            })
        )
        expect(immutableResult.status).toBe('refused')
        expect(immutableResult.refusalCode).toBe('immutable')
        expect(immutableResult.immutable).toBe(true)
        expect(immutableResult.resolvedDigest).toBe(immutableTag.digest)

        const limitedRegistry = new FakeRegistry()
        limitedRegistry.addTag('acme/api', 'v1')
        limitedRegistry.deleteStatus = 429
        limitedRegistry.deleteHeaders = { 'retry-after': '12' }
        const limited = makeService(limitedRegistry)
        const limitedResult = await limited.run(
            limited.service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'rate-limit',
            })
        )
        expect(limitedResult.status).toBe('failed')
        expect(limitedResult.refusalCode).toBe('rate_limited')
        expect(limitedResult.retryAfterSeconds).toBe(12)
        expect(limitedResult.dependency).toBe('registry-rate-limit')
    })

    it('retags and copies manifest bytes preserving media type, and refuses cross-repo copy with missing blobs', async () => {
        const registry = new FakeRegistry()
        const stored = registry.addTag('acme/api', 'v1')
        registry.addBlobs('acme/copy-target', [CONFIG, LAYER])
        const { service, run } = makeService(registry)
        const retag = await run(
            service.retag({
                registryId: 'r1',
                repository: 'acme/api',
                sourceReference: 'v1',
                targetTag: 'v1-retag',
                idempotencyKey: 'retag',
            })
        )
        expect(retag.status).toBe('succeeded')
        expect(retag.resolvedDigest).toBe(stored.digest)
        expect(retag.mediaType).toBe(MEDIA)
        expect(retag.targetTag).toBe('v1-retag')
        const retagPut = registry.puts.find((put) => put.tag === 'v1-retag')
        expect(retagPut?.contentType).toBe(MEDIA)
        expect(retagPut?.body).toBe(stored.bytes.toString('utf8'))
        expect(retagPut?.digest).toBe(stored.digest)

        const copy = await run(
            service.copy({
                sourceRegistryId: 'r1',
                sourceRepository: 'acme/api',
                sourceReference: 'v1',
                targetRegistryId: 'r1',
                targetRepository: 'acme/copy-target',
                targetTag: 'copied',
                idempotencyKey: 'copy-ok',
            })
        )
        expect(copy.status).toBe('succeeded')
        expect(copy.resolvedDigest).toBe(stored.digest)
        expect(copy.mediaType).toBe(MEDIA)
        expect(copy.targetRepository).toBe('acme/copy-target')
        const targetPut = registry.puts.find((put) => put.tag === 'copied')
        expect(targetPut?.contentType).toBe(MEDIA)
        expect(targetPut?.body).toBe(stored.bytes.toString('utf8'))

        const beforePuts = registry.puts.length
        const missing = await run(
            service.copy({
                sourceRegistryId: 'r1',
                sourceRepository: 'acme/api',
                sourceReference: 'v1',
                targetRegistryId: 'r1',
                targetRepository: 'acme/mirror',
                targetTag: 'copied',
                idempotencyKey: 'copy-missing',
            })
        )
        expect(missing.status).toBe('refused')
        expect(missing.refusalCode).toBe('missing_blobs')
        expect(missing.detail).toContain(CONFIG)
        expect(missing.dependency).toBe('registry-blobs')
        expect(registry.puts.length).toBe(beforePuts)
    })

    it('persists partial on post-write digest mismatch', async () => {
        const registry = new FakeRegistry()
        registry.addTag('acme/api', 'v1')
        registry.putHeaderMismatch = true
        const { service, run } = makeService(registry)
        const result = await run(
            service.retag({
                registryId: 'r1',
                repository: 'acme/api',
                sourceReference: 'v1',
                targetTag: 'v2',
                idempotencyKey: 'partial',
            })
        )
        expect(result.status).toBe('partial')
        expect(result.refusalCode).toBe('post_write_digest_mismatch')
        expect(result.detail).toContain('Manual path')
    })

    it('redacts credentials from persisted refusals/errors and outputs', async () => {
        const registry = new FakeRegistry()
        registry.addTag('acme/api', 'v1')
        registry.fetchError = new Error(
            'network failed password=s3cret-token Authorization: Bearer abc.def'
        )
        const { service, run, operations } = makeService(registry)
        const result = await run(
            service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'redacted',
            })
        )
        expect(result.status).toBe('failed')
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('s3cret-token')
        expect(serialized).not.toContain('abc.def')
        expect(serialized).not.toContain('Basic ')
        expect(JSON.stringify([...operations.values()])).not.toContain(
            's3cret-token'
        )
        expect(serialized).not.toContain('"password"')
        expect(serialized).not.toContain('"token"')
    })

    it('fails typed when the operation ledger cannot persist and refuses disabled/missing credentials', async () => {
        const registry = new FakeRegistry()
        registry.addTag('acme/api', 'v1')
        const failing = makeService(registry, { insertFail: true })
        await expect(
            failing.run(
                failing.service.deleteTag({
                    registryId: 'r1',
                    repository: 'acme/api',
                    tag: 'v1',
                    idempotencyKey: 'insert-fail',
                })
            )
        ).rejects.toBeInstanceOf(RegistryMutationLedgerUnavailable)
        expect(registry.fetchImpl).not.toHaveBeenCalled()

        const updateFailRegistry = new FakeRegistry()
        updateFailRegistry.addTag('acme/api', 'v1')
        const updating = makeService(updateFailRegistry, { updateFail: true })
        await expect(
            updating.run(
                updating.service.deleteTag({
                    registryId: 'r1',
                    repository: 'acme/api',
                    tag: 'v1',
                    idempotencyKey: 'update-fail',
                })
            )
        ).rejects.toBeInstanceOf(RegistryMutationLedgerUnavailable)

        const credentialRegistry = new FakeRegistry()
        const credential = makeService(credentialRegistry)
        const disabled = await credential.run(
            credential.service.deleteTag({
                registryId: 'r-disabled',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'disabled',
            })
        )
        expect(disabled.status).toBe('refused')
        expect(disabled.refusalCode).toBe('registry_credential_disabled')
        expect(disabled.dependency).toBe('registry-auth')
        expect(credentialRegistry.fetchImpl).not.toHaveBeenCalled()
    })

    it('rejects unauthorized role ceiling and cross-tenant reads/mutations', async () => {
        const registry = new FakeRegistry()
        registry.addTag('acme/api', 'v1')
        const viewer = makeService(registry, {}, 'viewer')
        await expect(
            viewer.run(viewer.service.listOperations({}))
        ).rejects.toBeInstanceOf(RegistryMutationForbidden)

        const { service, run } = makeService(registry)
        const created = await run(
            service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'tenant-op',
            })
        )
        const otherTenantList = await run(service.listOperations({}), 'org-2')
        expect(otherTenantList.operations).toEqual([])
        await expect(
            run(service.getOperation(created.id), 'org-2')
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        const otherTenantPolicies = await run(service.listPolicies({}), 'org-2')
        expect(otherTenantPolicies.policies).toEqual([])
        expect(created.organizationId).toBe('org-1')
        expect(created.actorId).toBe('u1')
        // Default tenant context never trusts caller-supplied org/actor fields.
        expect(DEFAULT_ORGANIZATION_ID).toBeTruthy()
    })

    it('lists operations scoped to the verification principal organization and validates inputs', async () => {
        const registry = new FakeRegistry()
        registry.addTag('acme/api', 'v1')
        const { service, run } = makeService(registry)
        const created = await run(
            service.deleteTag({
                registryId: 'r1',
                repository: 'acme/api',
                tag: 'v1',
                idempotencyKey: 'list-op',
            })
        )
        const listed = await run(service.listOperations({ registryId: 'r1' }))
        expect(listed.operations.map((op) => op.id)).toEqual([created.id])
        const fetched = await run(service.getOperation(created.id))
        expect(fetched.id).toBe(created.id)
        await expect(
            run(
                service.deleteTag({
                    registryId: 'r1',
                    repository: 'acme/API',
                    tag: 'v1',
                    idempotencyKey: 'invalid',
                })
            )
        ).rejects.toMatchObject({ _tag: 'FleetInvalid' })
    })
})
