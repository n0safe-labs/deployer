import { describe, expect, it } from 'vitest'

import type {
    RegistryMutationOperation,
    RegistryMutationTagPolicy,
} from '@deployer/bff-contracts/modules/registry-mutations/registry-mutations'

import {
    REGISTRY_MUTATION_STATUS_COPY,
    buildRegistryMutationsView,
    operationView,
    redactDisplayText,
} from './mutations-model'

const DIGEST = `sha256:${'a'.repeat(64)}`

const policy: RegistryMutationTagPolicy = {
    id: 'p1',
    organizationId: 'org-1',
    registryId: 'r1',
    repositoryPattern: 'acme/*',
    protectedTags: ['prod-*', 'latest'],
    preventDelete: true,
    preventOverwrite: true,
    enabled: true,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

function operation(
    overrides: Partial<RegistryMutationOperation> = {}
): RegistryMutationOperation {
    return {
        id: 'op-1',
        organizationId: 'org-1',
        registryId: 'r1',
        host: 'registry.test',
        repository: 'acme/api',
        sourceReference: 'v1',
        tag: 'v1',
        digest: null,
        resolvedDigest: DIGEST,
        mediaType: 'application/vnd.oci.image.manifest.v1+json',
        schemaMediaType: 'application/vnd.oci.image.manifest.v1+json',
        action: 'delete_tag',
        targetHost: null,
        targetRegistryId: null,
        targetRepository: null,
        targetTag: null,
        targetReference: null,
        status: 'succeeded',
        idempotencyKey: 'key-1',
        requestHash: 'b'.repeat(64),
        actorId: 'u1',
        dependency: null,
        refusalCode: null,
        detail: null,
        error: null,
        retryAfterSeconds: null,
        referrersChecked: false,
        hasReferrers: false,
        immutable: false,
        protected: false,
        startedAt: '2026-12-16T00:00:00.000Z',
        finishedAt: '2026-12-16T00:00:01.000Z',
        createdAt: '2026-12-16T00:00:00.000Z',
        ...overrides,
    }
}

describe('registry mutation status and refusal copy', () => {
    it('maps every status honestly without turning refusals into success', () => {
        expect(REGISTRY_MUTATION_STATUS_COPY.succeeded).toEqual({
            tone: 'live',
            word: 'Succeeded',
        })
        expect(REGISTRY_MUTATION_STATUS_COPY.refused.tone).toBe('fault')
        expect(REGISTRY_MUTATION_STATUS_COPY.failed.tone).toBe('fault')
        expect(REGISTRY_MUTATION_STATUS_COPY.partial.word).toBe(
            'Partially applied'
        )
        expect(REGISTRY_MUTATION_STATUS_COPY.pending.tone).toBe('motion')
        const refused = operationView(
            operation({
                status: 'refused',
                refusalCode: 'protected_tag',
                protected: true,
                detail: 'Tag prod-1 is protected by policy p1.',
            })
        )
        expect(refused.statusWord).toBe('Refused')
        expect(refused.refusal?.title).toContain('Protected tag')
        expect(refused.refusal?.protected).toBe(true)
        expect(refused.refusal?.detail).toContain('prod-1')
        expect(refused.canRetryWithNewKey).toBe(true)
        const succeeded = operationView(operation())
        expect(succeeded.refusal).toBeNull()
        expect(succeeded.canRetryWithNewKey).toBe(false)
    })

    it('maps immutable, referrer, shared-tag, missing-blob and rate-limit refusals', () => {
        const immutable = operationView(
            operation({
                status: 'refused',
                refusalCode: 'immutable',
                immutable: true,
                detail: '405 Method Not Allowed',
            })
        )
        expect(immutable.refusal?.title).toContain('immutable')
        expect(immutable.refusal?.immutable).toBe(true)

        const referrers = operationView(
            operation({
                status: 'refused',
                refusalCode: 'referrers_present',
                hasReferrers: true,
                referrersChecked: true,
                dependency: 'oci-referrers',
                detail: 'OCI referrers reference digest',
            })
        )
        expect(referrers.refusal?.title).toContain('referrers')
        expect(referrers.refusal?.hasReferrers).toBe(true)
        expect(referrers.refusal?.manualPath).toContain(
            'never silently deleted'
        )

        const shared = operationView(
            operation({
                status: 'refused',
                refusalCode: 'other_tags_share_digest',
                detail: 'other tags: v2',
            })
        )
        expect(shared.refusal?.title).toContain('share')

        const blobs = operationView(
            operation({
                status: 'refused',
                refusalCode: 'missing_blobs',
                detail: 'missing blobs',
            })
        )
        expect(blobs.refusal?.title).toContain('missing required blobs')
        expect(blobs.refusal?.manualPath).toContain('blobs')

        const limited = operationView(
            operation({
                status: 'failed',
                refusalCode: 'rate_limited',
                retryAfterSeconds: 30,
                detail: 'rate limited',
            })
        )
        expect(limited.refusal?.title).toContain('429')
        expect(limited.refusal?.retryAfterSeconds).toBe(30)
    })
})

describe('registry mutation management view', () => {
    it('maps tags/manifests/policies and computes protected state from globs', () => {
        const view = buildRegistryMutationsView({
            tags: {
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                tags: [
                    {
                        name: 'prod-1',
                        digest: DIGEST,
                        mediaType: 'application/vnd.oci.image.manifest.v1+json',
                        schemaMediaType:
                            'application/vnd.oci.image.manifest.v1+json',
                        sizeBytes: 2048,
                        updatedAt: '2026-12-16T00:00:00.000Z',
                        resolved: true,
                    },
                    {
                        name: 'dev',
                        digest: null,
                        mediaType: null,
                        schemaMediaType: null,
                        sizeBytes: null,
                        updatedAt: null,
                        resolved: false,
                    },
                ],
                nextCursor: null,
            },
            manifests: {
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                manifests: [
                    {
                        digest: DIGEST,
                        mediaType: 'application/vnd.oci.image.manifest.v1+json',
                        schemaMediaType:
                            'application/vnd.oci.image.manifest.v1+json',
                        sizeBytes: 1024,
                        updatedAt: null,
                        tags: ['prod-1'],
                    },
                ],
                nextCursor: null,
            },
            operations: [
                operation({
                    status: 'refused',
                    refusalCode: 'protected_tag',
                    protected: true,
                    detail: 'Tag prod-1 protected by policy p1',
                }),
            ],
            policies: [policy],
        })
        expect(view.repository).toBe('acme/api')
        expect(view.counts).toEqual({
            tags: 2,
            manifests: 1,
            operations: 1,
            policies: 1,
        })
        expect(view.tags[0]).toMatchObject({
            name: 'prod-1',
            digestLabel: `sha256:${'a'.repeat(12)}…`,
            protectedDelete: true,
            protectedOverwrite: true,
        })
        expect(view.tags[0]?.deleteDisabledReason).toContain('p1')
        expect(view.tags[1]).toMatchObject({
            name: 'dev',
            resolved: false,
            protectedDelete: false,
        })
        expect(view.tags[1]?.manifestNote).toContain('did not report')
        expect(view.manifests[0]?.tagsLabel).toBe('prod-1')
        expect(view.operations[0]?.refusal?.protected).toBe(true)
        expect(view.policies[0]?.summary).toBe(
            'blocks delete and blocks overwrite'
        )
        expect(view.state.kind).toBe('ready')
        expect(JSON.stringify(view)).not.toContain('password')
        expect(JSON.stringify(view)).not.toContain('token')
    })

    it('reports loading/error/empty states without faking empty success on error', () => {
        const loading = buildRegistryMutationsView({ loading: true })
        expect(loading.state.kind).toBe('loading')
        expect(loading.tagState.kind).toBe('loading')

        const error = buildRegistryMutationsView({
            error: 'Fleet ledger unavailable password=abc123 Bearer xyz.abc',
            tags: {
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                tags: [],
                nextCursor: null,
            },
        })
        expect(error.state.kind).toBe('error')
        expect(error.state.detail).not.toContain('abc123')
        expect(error.state.detail).not.toContain('xyz.abc')
        expect(error.tagState.kind).toBe('error')

        const empty = buildRegistryMutationsView({
            registryId: 'r1',
            tags: {
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                tags: [],
                nextCursor: null,
            },
            manifests: {
                registryId: 'r1',
                host: 'registry.test',
                repository: 'acme/api',
                manifests: [],
                nextCursor: null,
            },
            operations: [],
            policies: [],
        })
        expect(empty.tagState.kind).toBe('empty')
        expect(empty.manifestState.kind).toBe('empty')
        expect(empty.operationState.kind).toBe('empty')
        expect(empty.policyState.kind).toBe('empty')
    })

    it('redacts secret-looking text from detail/error lines', () => {
        expect(
            redactDisplayText(
                'failed Authorization: Bearer tok.123 password=s3cret access_token=abc'
            )
        ).toBe(
            'failed Authorization: [redacted] password=[redacted] access_token=[redacted]'
        )
        const view = buildRegistryMutationsView({
            operations: [
                operation({
                    status: 'failed',
                    refusalCode: 'unexpected_error',
                    error: 'boom Bearer secret-token password=shh',
                }),
            ],
            policies: null,
        })
        expect(view.operations[0]?.error).not.toContain('secret-token')
        expect(view.operations[0]?.error).not.toContain('shh')
        expect(JSON.stringify(view)).not.toContain('secret-token')
    })
})
