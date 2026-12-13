import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequestPreviewRow } from '@deployer/schema/global/platform/preview-environment'

import { FleetUnauthorized } from '@/core/fleet.errors'
import { GitProviderConnectionsStore } from '@/modules/git-providers/repositories/git-provider-connections.repository'
import { GitProviderSignatureService } from '@/modules/git-providers/services/git-provider-signature/git-provider-signature.service'
import type {
    GitProviderConnectionSecrets,
    GitProviderStatusState,
} from '@/modules/git-providers/services/git-provider.types'
import { DeploymentTriggerGateway } from '@/modules/providers/code/github/services/deployment-trigger/deployment-trigger.gateway'
import { PreviewProvisioningService } from '@/modules/providers/code/github/services/preview-provisioning/preview-provisioning.service'

import { PullRequestPreviewsStore } from '../../repositories/pull-request-previews.repository'

import {
    connectionCoversRepository,
    PreviewLifecycleService,
    previewNameFor,
} from './preview-lifecycle.service'
import { PreviewStatusService } from '../preview-status/preview-status.service'

import type { ParsedPullRequestEvent } from '../preview-event/preview-event.parser'
import type { PreviewStatusTransitionInput } from '../preview-status/preview-status.service'

function makeRow(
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
        serviceId: '1a2b3c4d-0000-4000-8000-000000000001',
        projectId: 'project-1',
        environmentName: 'preview',
        status: 'queued',
        statusDetail: null,
        previewName: 'pr-7-1a2b3c4d',
        previewDomain: null,
        previewUrl: null,
        deploymentId: null,
        legacyPreviewId: null,
        ttlAt: new Date(now.getTime() + 86_400_000),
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

const opened: ParsedPullRequestEvent = {
    provider: 'github',
    action: 'opened',
    repositoryFullName: 'acme/app',
    repositoryUrl: 'https://github.com/acme/app.git',
    repositoryExternalId: '42',
    pullRequestNumber: 7,
    headSha: 'head-sha',
    headBranch: 'feat/x',
    baseBranch: 'main',
    baseSha: 'base-sha',
    pullRequestUrl: 'https://github.com/acme/app/pull/7',
    isFork: false,
    deliveryId: 'delivery-1',
}

const linkedService = {
    id: '1a2b3c4d-0000-4000-8000-000000000001',
    projectId: 'project-1',
    name: 'web',
    repositoryUrl: 'https://github.com/acme/app.git',
}

let rows: PullRequestPreviewRow[] = []
let services = [linkedService]
let legacy: {
    id: string
    deploymentId: string
    expiresAt: Date | null
    isActive: boolean
} | null = null
let admission = { allowed: true, reason: 'admitted' }
let provisionResult: {
    action: 'provisioned' | 'cleaned' | 'skipped'
    reason: string
    host: string | null
    dnsRecord: null
    routeApplied: boolean
    recorded: boolean
    resourceRemoved?: boolean
} = {
    action: 'provisioned',
    reason: 'preview_provisioned',
    host: 'pr-7-1a2b3c4d.example.com',
    dnsRecord: null,
    routeApplied: true,
    recorded: true,
}

const transitions: {
    state: GitProviderStatusState
    input: PreviewStatusTransitionInput
}[] = []
const removals: string[] = []

const store = {
    findServicesByRepository: vi.fn(() => Effect.succeed(services)),
    findByPullRequest: vi.fn((connectionId, repo, prNumber) =>
        Effect.succeed(
            rows.filter(
                (row) =>
                    row.connectionId === connectionId &&
                    row.repositoryFullName === repo &&
                    row.pullRequestNumber === prNumber
            )
        )
    ),
    upsert: vi.fn(
        (input: {
            connectionId: string
            provider: string
            repositoryExternalId: string | null
            repositoryFullName: string
            repositoryUrl: string
            pullRequestNumber: number
            headSha: string
            headBranch: string | null
            baseBranch: string
            baseSha: string | null
            serviceId: string
            projectId: string
            previewName: string
            status: PullRequestPreviewRow['status']
            deliveryId: string
            ttlAt: Date | null
        }) => {
            const index = rows.findIndex(
                (row) =>
                    row.connectionId === input.connectionId &&
                    row.repositoryFullName === input.repositoryFullName &&
                    row.pullRequestNumber === input.pullRequestNumber &&
                    row.serviceId === input.serviceId
            )
            const now = new Date('2026-01-01T00:00:00Z')
            const row: PullRequestPreviewRow = {
                ...makeRow(),
                ...input,
                id:
                    index === -1
                        ? `preview-${String(rows.length + 1)}`
                        : rows[index]!.id,
                statusDetail: null,
                closedAt: null,
                lastDeliveryId: input.deliveryId,
                createdAt: now,
                updatedAt: now,
            }
            if (index === -1) rows.push(row)
            else rows[index] = row
            return Effect.succeed({ row, created: index === -1 })
        }
    ),
    markSkipped: vi.fn((id: string, reason: string) => {
        const row = rows.find((candidate) => candidate.id === id)
        if (row === undefined) return Effect.succeed(null)
        row.status = 'skipped'
        row.statusDetail = reason
        return Effect.succeed(row)
    }),
    markProvisioning: vi.fn(
        (
            id: string,
            input: {
                status: PullRequestPreviewRow['status']
                detail: string | null
                deploymentId?: string | null
                previewDomain?: string | null
                previewUrl?: string | null
                legacyPreviewId?: string | null
                ttlAt?: Date | null
            }
        ) => {
            const row = rows.find((candidate) => candidate.id === id)
            if (row === undefined) return Effect.succeed(null)
            row.status = input.status
            row.statusDetail = input.detail
            if (input.deploymentId !== undefined) {
                row.deploymentId = input.deploymentId
            }
            if (input.previewDomain !== undefined) {
                row.previewDomain = input.previewDomain
            }
            if (input.previewUrl !== undefined) {
                row.previewUrl = input.previewUrl
            }
            if (input.legacyPreviewId !== undefined) {
                row.legacyPreviewId = input.legacyPreviewId
            }
            if (input.ttlAt !== undefined) row.ttlAt = input.ttlAt
            if (input.status === 'destroying') row.closedAt = new Date()
            return Effect.succeed(row)
        }
    ),
    findLegacyPreviewBySubdomain: vi.fn(() => Effect.succeed(legacy)),
    touchDelivery: vi.fn(
        (
            id: string,
            deliveryId: string,
            headSha: string,
            headBranch: string | null,
            baseBranch: string
        ) => {
            const row = rows.find((candidate) => candidate.id === id)
            if (row === undefined) return Effect.succeed(null)
            row.lastDeliveryId = deliveryId
            row.headSha = headSha
            row.headBranch = headBranch
            row.baseBranch = baseBranch
            return Effect.succeed(row)
        }
    ),
    findById: vi.fn((id: string) =>
        Effect.succeed(rows.find((candidate) => candidate.id === id) ?? null)
    ),
    markDestroyed: vi.fn(
        (
            id: string,
            input: { detail?: string | null; resourceRemoved?: boolean } = {}
        ) => {
            const row = rows.find((candidate) => candidate.id === id)
            if (row === undefined) return Effect.succeed(null)
            row.status = 'destroyed'
            row.statusDetail = input.detail ?? null
            return Effect.succeed(row)
        }
    ),
}

const statusService = {
    transition: vi.fn(
        (
            _preview: PullRequestPreviewRow,
            state: GitProviderStatusState,
            input: PreviewStatusTransitionInput
        ) => {
            transitions.push({ state, input })
            return Effect.succeed({ check: null, refused: false })
        }
    ),
    remove: vi.fn((_preview: PullRequestPreviewRow, deliveryId: string) => {
        removals.push(deliveryId)
        return Effect.succeed({ check: null, refused: false })
    }),
}

const provisioning = {
    canProvisionPreview: vi.fn(() => Effect.succeed(admission)),
    provisionPreview: vi.fn(() => Effect.succeed(provisionResult)),
    cleanupPreview: vi.fn(() =>
        Effect.succeed({
            action: 'cleaned',
            reason: 'preview_cleaned',
            host: 'pr-7-1a2b3c4d.example.com',
            dnsRecord: null,
            routeApplied: true,
            recorded: false,
            resourceRemoved: true,
        })
    ),
}

const gateway = {
    triggerDeployment: vi.fn(
        (): Effect.Effect<{ deploymentId: string; status: string }, unknown> =>
            Effect.succeed({ deploymentId: 'deployment-9', status: 'queued' })
    ),
    relay: vi.fn(),
    teardownPreview: vi.fn(),
    deployPreviewRun: vi.fn(),
    teardownPreviewRun: vi.fn(),
}

const connections = {
    findById: vi.fn(() => Effect.succeed(connection)),
    listWebhookCandidates: vi.fn(() => Effect.succeed([connection])),
    listActiveByProvider: vi.fn(() => Effect.succeed([connection])),
}

const signature = {
    verify: vi.fn(() => Effect.succeed(connection)),
}

function run<A>(effect: Effect.Effect<A, unknown, any>): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(PullRequestPreviewsStore, store as never),
            Effect.provideService(PreviewStatusService, statusService as never),
            Effect.provideService(
                PreviewProvisioningService,
                provisioning as never
            ),
            Effect.provideService(DeploymentTriggerGateway, gateway as never),
            Effect.provideService(
                GitProviderConnectionsStore,
                connections as never
            ),
            Effect.provideService(
                GitProviderSignatureService,
                signature as never
            )
        ) as Effect.Effect<A>
    )
}

function service() {
    return new PreviewLifecycleService.live()
}

beforeEach(() => {
    rows = []
    services = [linkedService]
    legacy = null
    admission = { allowed: true, reason: 'admitted' }
    provisionResult = {
        action: 'provisioned',
        reason: 'preview_provisioned',
        host: 'pr-7-1a2b3c4d.example.com',
        dnsRecord: null,
        routeApplied: true,
        recorded: true,
    }
    transitions.length = 0
    removals.length = 0
    gateway.triggerDeployment.mockImplementation(() =>
        Effect.succeed({ deploymentId: 'deployment-9', status: 'queued' })
    )
    provisioning.canProvisionPreview.mockImplementation(() =>
        Effect.succeed(admission)
    )
    provisioning.provisionPreview.mockImplementation(() =>
        Effect.succeed(provisionResult)
    )
    vi.clearAllMocks()
})

describe('PreviewLifecycleService', () => {
    it('answers a duplicate delivery from the stored row', async () => {
        rows = [
            makeRow({
                status: 'ready',
                lastDeliveryId: 'delivery-1',
                deliveryId: 'delivery-1',
            }),
        ]

        const result = await run(service().handleEvent(connection, opened))

        expect(result.previews).toEqual([
            {
                id: 'preview-1',
                serviceId: '1a2b3c4d-0000-4000-8000-000000000001',
                status: 'ready',
                reason: 'duplicate_delivery',
            },
        ])
        expect(gateway.triggerDeployment).not.toHaveBeenCalled()
        expect(store.upsert).not.toHaveBeenCalled()
    })

    it('does not redeploy the same head commit', async () => {
        rows = [
            makeRow({
                status: 'ready',
                headSha: 'head-sha',
                lastDeliveryId: 'delivery-old',
            }),
        ]

        const result = await run(service().handleEvent(connection, opened))

        expect(result.previews[0]?.reason).toBe('no_change')
        expect(store.touchDelivery).toHaveBeenCalledWith(
            'preview-1',
            'delivery-1',
            'head-sha',
            'feat/x',
            'main'
        )
        expect(gateway.triggerDeployment).not.toHaveBeenCalled()
        expect(provisioning.provisionPreview).not.toHaveBeenCalled()
    })

    it('redeploys a new head commit and writes the legacy facts back', async () => {
        rows = [
            makeRow({
                status: 'ready',
                headSha: 'old-sha',
                lastDeliveryId: 'delivery-old',
            }),
        ]
        const expiresAt = new Date('2026-02-01T00:00:00Z')
        legacy = {
            id: 'legacy-1',
            deploymentId: 'deployment-legacy',
            expiresAt,
            isActive: true,
        }

        const result = await run(service().handleEvent(connection, opened))

        expect(result.previews).toEqual([
            {
                id: 'preview-1',
                serviceId: '1a2b3c4d-0000-4000-8000-000000000001',
                status: 'ready',
                reason: null,
            },
        ])
        expect(gateway.triggerDeployment).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: '1a2b3c4d-0000-4000-8000-000000000001',
                branch: 'refs/pull/7/head',
                commitSha: 'head-sha',
                environment: 'preview',
                deliveryId: 'delivery-1',
                sourceType: 'github',
                pullRequestNumber: 7,
            })
        )
        expect(provisioning.provisionPreview).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: '1a2b3c4d-0000-4000-8000-000000000001',
                previewName: 'pr-7-1a2b3c4d',
                deploymentId: 'deployment-9',
            })
        )
        expect(store.markProvisioning).toHaveBeenCalledWith(
            'preview-1',
            expect.objectContaining({
                status: 'ready',
                previewDomain: 'pr-7-1a2b3c4d.example.com',
                previewUrl: 'https://pr-7-1a2b3c4d.example.com',
                legacyPreviewId: 'legacy-1',
                deploymentId: 'deployment-legacy',
                ttlAt: expiresAt,
            })
        )
        expect(transitions.map((entry) => entry.state)).toEqual([
            'queued',
            'in_progress',
            'success',
        ])
        expect(transitions.at(-1)?.input).toMatchObject({
            targetUrl: 'https://pr-7-1a2b3c4d.example.com',
        })
    })

    it('settles a refused provisioning on the row and the check', async () => {
        provisionResult = {
            action: 'skipped',
            reason: 'no_domain_mapping',
            host: null,
            dnsRecord: null,
            routeApplied: false,
            recorded: false,
        }

        const result = await run(service().handleEvent(connection, opened))

        expect(result.previews[0]).toMatchObject({
            status: 'failed',
            reason: 'no_domain_mapping',
        })
        expect(store.markProvisioning).toHaveBeenLastCalledWith(
            'preview-1',
            expect.objectContaining({
                status: 'failed',
                detail: 'no_domain_mapping',
            })
        )
        expect(transitions.at(-1)?.state).toBe('failure')
    })

    it('settles a deployment trigger failure on the row and the check', async () => {
        gateway.triggerDeployment.mockImplementationOnce(() =>
            Effect.fail(new Error('runtime unavailable'))
        )

        const result = await run(service().handleEvent(connection, opened))

        expect(result.previews[0]).toMatchObject({
            status: 'failed',
            reason: 'runtime unavailable',
        })
        expect(store.markProvisioning).toHaveBeenLastCalledWith(
            'preview-1',
            expect.objectContaining({
                status: 'failed',
                detail: 'runtime unavailable',
            })
        )
        expect(transitions.at(-1)?.state).toBe('failure')
    })

    it('tears down every service row of a closed pull request', async () => {
        services = [
            linkedService,
            {
                id: '2b3c4d5e-0000-4000-8000-000000000002',
                projectId: 'project-1',
                name: 'api',
                repositoryUrl: 'https://github.com/acme/app.git',
            },
        ]
        rows = [
            makeRow({
                id: 'preview-1',
                serviceId: '1a2b3c4d-0000-4000-8000-000000000001',
                lastDeliveryId: 'delivery-old',
            }),
            makeRow({
                id: 'preview-2',
                serviceId: '2b3c4d5e-0000-4000-8000-000000000002',
                previewName: 'pr-7-2b3c4d5e',
                lastDeliveryId: 'delivery-old',
            }),
        ]

        const result = await run(
            service().handleEvent(connection, {
                ...opened,
                action: 'closed',
            })
        )

        expect(result.previews.map((preview) => preview.status)).toEqual([
            'destroyed',
            'destroyed',
        ])
        expect(provisioning.cleanupPreview).toHaveBeenCalledTimes(2)
        expect(provisioning.cleanupPreview).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: '1a2b3c4d-0000-4000-8000-000000000001',
                trigger: 'close',
            })
        )
        expect(store.markDestroyed).toHaveBeenCalledTimes(2)
        expect(statusService.remove).toHaveBeenCalledTimes(2)
    })

    it('answers a duplicate close delivery from the stored row', async () => {
        rows = [
            makeRow({
                id: 'preview-1',
                status: 'destroyed',
                lastDeliveryId: 'delivery-1',
                deliveryId: 'delivery-1',
            }),
        ]

        const result = await run(
            service().handleEvent(connection, {
                ...opened,
                action: 'closed',
            })
        )

        expect(result.previews[0]).toMatchObject({
            status: 'destroyed',
            reason: 'duplicate_delivery',
        })
        expect(provisioning.cleanupPreview).not.toHaveBeenCalled()
    })

    it('marks a preview skipped when admission refuses it, without deploying', async () => {
        admission = { allowed: false, reason: 'preview_cap_reached' }

        const result = await run(service().handleEvent(connection, opened))

        expect(result.previews[0]).toMatchObject({
            status: 'skipped',
            reason: 'preview_cap_reached',
        })
        expect(store.markSkipped).toHaveBeenCalledWith(
            'preview-1',
            'preview_cap_reached'
        )
        expect(gateway.triggerDeployment).not.toHaveBeenCalled()
        expect(transitions.at(-1)?.state).toBe('failure')
    })

    it('marks a fork skipped and never deploys it', async () => {
        const result = await run(
            service().handleEvent(connection, { ...opened, isFork: true })
        )

        expect(result.previews[0]).toMatchObject({
            status: 'skipped',
            reason: 'fork_preview_requires_opt_in',
        })
        expect(store.markSkipped).toHaveBeenCalledWith(
            'preview-1',
            'fork_preview_requires_opt_in'
        )
        expect(gateway.triggerDeployment).not.toHaveBeenCalled()
    })

    it('builds a DNS-safe preview name unique per service', () => {
        expect(previewNameFor(42, 'ABCDEF12-3456-7890')).toBe('pr-42-abcdef12')
        expect(previewNameFor(42, 'FFFF1111-3456-7890')).not.toBe(
            previewNameFor(42, 'ABCDEF12-3456-7890')
        )
    })
})

describe('connectionCoversRepository', () => {
    it('accepts a GitHub repository owned by the connection account', () => {
        expect(connectionCoversRepository(connection, opened)).toEqual({
            covered: true,
            reason: null,
        })
    })

    it('refuses a GitHub repository owned by another account', () => {
        const coverage = connectionCoversRepository(connection, {
            ...opened,
            repositoryFullName: 'evil/app',
            repositoryUrl: 'https://github.com/evil/app.git',
        })

        expect(coverage.covered).toBe(false)
        expect(coverage.reason).toContain("'evil'")
    })

    it('refuses a different host, even for the same owner', () => {
        const coverage = connectionCoversRepository(connection, {
            ...opened,
            repositoryUrl: 'https://github.example.com/acme/app.git',
        })

        expect(coverage.covered).toBe(false)
        expect(coverage.reason).toContain('host')
    })

    it('keeps a Gitea repository under the connection base path', () => {
        const giteaConnection: GitProviderConnectionSecrets = {
            ...connection,
            provider: 'gitea',
            baseUrl: 'https://example.com/gitea',
        }
        const inside = connectionCoversRepository(giteaConnection, {
            ...opened,
            provider: 'gitea',
            repositoryFullName: 'acme/app',
            repositoryUrl: 'https://example.com/gitea/acme/app.git',
        })
        const outside = connectionCoversRepository(giteaConnection, {
            ...opened,
            provider: 'gitea',
            repositoryFullName: 'acme/app',
            repositoryUrl: 'https://example.com/other/acme/app.git',
        })

        expect(inside.covered).toBe(true)
        expect(outside.covered).toBe(false)
    })

    it('normalizes the Bitbucket workspace and accepts only its own', () => {
        const bitbucketConnection: GitProviderConnectionSecrets = {
            ...connection,
            provider: 'bitbucket',
            baseUrl: 'https://api.bitbucket.org/2.0',
            accountLogin: '@Acme',
        }
        const covered = connectionCoversRepository(bitbucketConnection, {
            ...opened,
            provider: 'bitbucket',
            repositoryFullName: 'acme/app',
            repositoryUrl: 'https://bitbucket.org/acme/app',
        })
        const refused = connectionCoversRepository(bitbucketConnection, {
            ...opened,
            provider: 'bitbucket',
            repositoryFullName: 'other/app',
            repositoryUrl: 'https://bitbucket.org/other/app',
        })

        expect(covered.covered).toBe(true)
        expect(refused.covered).toBe(false)
    })
})

describe('PreviewLifecycleService webhook gate', () => {
    it('refuses a verified delivery whose repository the connection does not cover', async () => {
        expect.assertions(2)

        try {
            await run(
                service().handleVerifiedWebhook(
                    'github',
                    {
                        'x-github-event': 'pull_request',
                        'x-github-delivery': 'delivery-1',
                    },
                    '{}',
                    {
                        action: 'opened',
                        pull_request: {
                            number: 7,
                            head: {
                                sha: 'head-sha',
                                ref: 'feat/x',
                                repo: { fork: false },
                            },
                            base: { ref: 'main', sha: 'base-sha' },
                            html_url: 'https://github.com/evil/app/pull/7',
                        },
                        repository: {
                            id: 9,
                            full_name: 'evil/app',
                            clone_url: 'https://github.com/evil/app.git',
                        },
                    }
                )
            )
        } catch (error) {
            expect(error).toBeInstanceOf(FleetUnauthorized)
            expect((error as Error).message).toContain('evil')
        }
    })
})
