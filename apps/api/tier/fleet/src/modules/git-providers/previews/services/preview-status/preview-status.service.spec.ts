import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestPreviewRow } from '@deployer/schema/global/platform/preview-environment'
import type { PreviewStatusCheckRow } from '@deployer/schema/global/platform/preview-status-check'

import { GitHub, type GitHubShape } from '@/core/ports/github.port'
import { GitProviderConnectionsStore } from '@/modules/git-providers/repositories/git-provider-connections.repository'
import { GitProviderClientRegistry } from '@/modules/git-providers/services/git-provider-client/git-provider-client.registry'
import {
    GitProviderApiError,
    type GitProviderConnectionSecrets,
} from '@/modules/git-providers/services/git-provider.types'

import { PreviewStatusChecksStore } from '../../repositories/preview-status-checks.repository'

import { PreviewStatusService } from './preview-status.service'

function makePreview(
    overrides: Partial<PullRequestPreviewRow> = {}
): PullRequestPreviewRow {
    const now = new Date('2026-01-01T00:00:00Z')
    return {
        id: 'preview-1',
        connectionId: 'connection-1',
        provider: 'github',
        repositoryExternalId: '42',
        repositoryFullName: 'acme/app',
        repositoryUrl: 'https://github.com/acme/app.git',
        pullRequestNumber: 7,
        headSha: 'head-sha',
        headBranch: 'feat/x',
        baseBranch: 'main',
        baseSha: 'base-sha',
        serviceId: 'service-1',
        projectId: 'project-1',
        environmentName: 'preview',
        status: 'provisioning',
        statusDetail: null,
        previewName: 'pr-7-service1',
        previewDomain: null,
        previewUrl: null,
        deploymentId: 'deployment-1',
        legacyPreviewId: null,
        ttlAt: new Date(now.getTime() + 3_600_000),
        closedAt: null,
        deliveryId: 'delivery-1',
        lastDeliveryId: 'delivery-1',
        metadata: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

const connection: GitProviderConnectionSecrets & {
    status: string
    isActive: boolean
} = {
    id: 'connection-1',
    name: 'acme',
    provider: 'github',
    baseUrl: 'https://api.github.com',
    authKind: 'app',
    accountLogin: 'acme',
    username: null,
    appId: '1',
    clientId: null,
    installationId: '2',
    privateKey: 'private-key',
    clientSecret: 'client-secret',
    accessToken: null,
    webhookSecret: 'webhook-secret',
    status: 'connected',
    isActive: true,
}

let checks: PreviewStatusCheckRow[] = []

function fakeChecksStore() {
    return {
        upsert: vi.fn(
            (input: {
                previewId: string
                provider: string
                repositoryFullName: string
                commitSha: string
                state: PreviewStatusCheckRow['state']
                context: string
                targetUrl: string | null
                externalCheckId: string | null
                deliveryId: string
                refusalReason: string | null
            }) => {
                const index = checks.findIndex(
                    (row) =>
                        row.previewId === input.previewId &&
                        row.commitSha === input.commitSha
                )
                const previous = index === -1 ? null : checks[index]
                const now = new Date('2026-01-01T00:00:00Z')
                const row: PreviewStatusCheckRow = {
                    id: previous?.id ?? 'check-1',
                    previewId: input.previewId,
                    provider: input.provider,
                    repositoryFullName: input.repositoryFullName,
                    commitSha: input.commitSha,
                    state: input.state,
                    context: input.context,
                    targetUrl: input.targetUrl,
                    externalCheckId:
                        input.externalCheckId ??
                        previous?.externalCheckId ??
                        null,
                    deliveryId: input.deliveryId,
                    lastDeliveryId: input.deliveryId,
                    refusalReason: input.refusalReason,
                    createdAt: previous?.createdAt ?? now,
                    updatedAt: now,
                }
                if (index === -1) checks.push(row)
                else checks[index] = row
                return Effect.succeed({ previous, row })
            }
        ),
        markExternalId: vi.fn((id: string, externalCheckId: string) => {
            const row = checks.find((candidate) => candidate.id === id)
            if (row === undefined) return Effect.succeed(null)
            row.externalCheckId = externalCheckId
            return Effect.succeed(row)
        }),
        markRefusal: vi.fn((id: string, reason: string) => {
            const row = checks.find((candidate) => candidate.id === id)
            if (row === undefined) return Effect.succeed(null)
            row.refusalReason = reason
            return Effect.succeed(row)
        }),
        findForPreview: vi.fn(() => Effect.succeed(null)),
        findByPreviewAndSha: vi.fn(() => Effect.succeed(null)),
        latestForPreviews: vi.fn(() => Effect.succeed([])),
    }
}

let checksStore = fakeChecksStore()
let postStatus = vi.fn()

const registry = {
    probe: vi.fn(),
    listRepositories: vi.fn(),
    listBranches: vi.fn(),
    registerWebhook: vi.fn(),
    removeWebhook: vi.fn(),
    postStatus: (...args: unknown[]) => postStatus(...args),
}

/** The service under test, with its collaborators faked and the tail settled. */
function service() {
    return new PreviewStatusService.live()
}

const connections = {
    findById: vi.fn(() => Effect.succeed(connection)),
    listWebhookCandidates: vi.fn(() => Effect.succeed([])),
    listActiveByProvider: vi.fn(() => Effect.succeed([])),
}

function run<A>(effect: Effect.Effect<A, unknown, any>): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                GitProviderConnectionsStore,
                connections as never
            ),
            Effect.provideService(
                PreviewStatusChecksStore,
                checksStore as never
            ),
            Effect.provideService(GitProviderClientRegistry, registry as never),
            Effect.provideService(GitHub, {} as GitHubShape)
        ) as Effect.Effect<A>
    )
}

beforeEach(() => {
    checks = []
    checksStore = fakeChecksStore()
    postStatus = vi.fn(() =>
        Effect.succeed({
            externalId: 'check-run-1',
            providerSupportsUpdate: true,
        })
    )
})

describe('PreviewStatusService', () => {
    it('publishes the state and persists the provider check id', async () => {
        const result = await run(
            service().transition(makePreview(), 'queued', {
                description: 'Preview queued',
                targetUrl: null,
                deliveryId: 'delivery-1',
            })
        )

        expect(result.refused).toBe(false)
        expect(result.check?.externalCheckId).toBe('check-run-1')
        expect(postStatus).toHaveBeenCalledTimes(1)
        expect(postStatus.mock.calls[0]?.[1]).toMatchObject({
            repositoryFullName: 'acme/app',
            commitSha: 'head-sha',
            state: 'queued',
            context: 'deployer/preview',
            description: 'Preview queued',
            targetUrl: null,
        })
        expect(checksStore.markExternalId).toHaveBeenCalledWith(
            'check-1',
            'check-run-1'
        )
    })

    it('does not post again for the same delivery and state', async () => {
        checks.push({
            id: 'check-1',
            previewId: 'preview-1',
            provider: 'github',
            repositoryFullName: 'acme/app',
            commitSha: 'head-sha',
            state: 'queued',
            context: 'deployer/preview',
            targetUrl: null,
            externalCheckId: null,
            deliveryId: 'delivery-1',
            lastDeliveryId: 'delivery-1',
            refusalReason: null,
            createdAt: new Date(),
            updatedAt: new Date(),
        })

        const result = await run(
            service().transition(makePreview(), 'queued', {
                description: 'Preview queued',
                targetUrl: null,
                deliveryId: 'delivery-1',
            })
        )

        expect(result.refused).toBe(false)
        expect(postStatus).not.toHaveBeenCalled()
    })

    it('refuses a not-configured connection and persists the reason', async () => {
        connection.status = 'not_configured'
        const result = await run(
            service().transition(makePreview(), 'queued', {
                description: 'Preview queued',
                targetUrl: null,
                deliveryId: 'delivery-1',
            })
        )
        connection.status = 'connected'

        expect(result.refused).toBe(true)
        expect(checks[0]?.refusalReason).toBe('provider_not_connected')
        expect(postStatus).not.toHaveBeenCalled()
    })

    it('refuses an unauthorized connection with provider_unauthorized', async () => {
        connection.status = 'unauthorized'
        const result = await run(
            service().transition(makePreview(), 'queued', {
                description: 'Preview queued',
                targetUrl: null,
                deliveryId: 'delivery-1',
            })
        )
        connection.status = 'connected'

        expect(result.refused).toBe(true)
        expect(checks[0]?.refusalReason).toBe('provider_unauthorized')
    })

    it('maps a provider unsupported failure onto provider_unsupported', async () => {
        postStatus = vi.fn(() =>
            Effect.fail(
                new GitProviderApiError(
                    'unsupported',
                    'missing checks:write',
                    'github',
                    403
                )
            )
        )

        const result = await run(
            service().transition(makePreview(), 'in_progress', {
                description: 'Preview deploying',
                targetUrl: null,
                deliveryId: 'delivery-1',
            })
        )

        expect(result.refused).toBe(true)
        expect(checks[0]?.refusalReason).toBe('provider_unsupported')
        expect(checksStore.markRefusal).toHaveBeenCalledWith(
            'check-1',
            'provider_unsupported'
        )
    })

    it('passes the stored external check id so GitHub updates the same check', async () => {
        checks.push({
            id: 'check-1',
            previewId: 'preview-1',
            provider: 'github',
            repositoryFullName: 'acme/app',
            commitSha: 'head-sha',
            state: 'queued',
            context: 'deployer/preview',
            targetUrl: null,
            externalCheckId: 'check-9',
            deliveryId: 'delivery-old',
            lastDeliveryId: 'delivery-old',
            refusalReason: null,
            createdAt: new Date(),
            updatedAt: new Date(),
        })

        await run(
            service().transition(makePreview(), 'in_progress', {
                description: 'Preview deploying',
                targetUrl: null,
                deliveryId: 'delivery-new',
            })
        )

        expect(postStatus.mock.calls[0]?.[1]).toMatchObject({
            externalCheckId: 'check-9',
        })
    })
})
