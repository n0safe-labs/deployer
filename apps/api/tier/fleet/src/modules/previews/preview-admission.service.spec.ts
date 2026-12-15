import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    resolvePreviewPolicy,
    type PreviewPolicy,
} from '@deployer/runtime-contracts'
import type { PullRequestPreviewRow } from '@deployer/schema/global/platform/preview-environment'

import { FleetDb } from '@/core/database/fleet-db'

import { PreviewAdmissionService } from './preview-admission.service'
import { PreviewProtectionService } from './preview-protection.service'

function makePreview(
    overrides: Partial<PullRequestPreviewRow> = {}
): PullRequestPreviewRow {
    const now = new Date('2026-01-01T00:00:00Z')
    return {
        id: '11111111-1111-4111-8111-111111111111',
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
        serviceId: '22222222-2222-4222-8222-222222222222',
        projectId: '33333333-3333-4333-8333-333333333333',
        environmentName: 'preview',
        status: 'queued',
        statusDetail: null,
        previewName: 'pr-7-22222222',
        previewDomain: null,
        previewUrl: null,
        deploymentId: null,
        legacyPreviewId: null,
        ttlAt: null,
        closedAt: null,
        deliveryId: 'delivery-1',
        lastDeliveryId: 'delivery-1',
        metadata: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

const linkedService = {
    id: '22222222-2222-4222-8222-222222222222',
    projectId: '33333333-3333-4333-8333-333333333333',
    name: 'web',
    repositoryUrl: 'https://github.com/acme/app.git',
}

const event = {
    provider: 'github' as const,
    action: 'opened' as const,
    repositoryFullName: 'acme/app',
    repositoryUrl: 'https://github.com/acme/app.git',
    repositoryExternalId: '42',
    pullRequestNumber: 7,
    headSha: 'head-sha',
    headBranch: 'feat/x',
    baseBranch: 'main',
    baseSha: 'base-sha',
    pullRequestUrl: null,
    isFork: false,
    deliveryId: 'delivery-1',
}

function policy(overrides: Partial<PreviewPolicy> = {}): PreviewPolicy {
    return { ...resolvePreviewPolicy({}), ...overrides }
}

function fakeDb(input: { selects?: unknown[][]; inserted?: { id: string }[] }) {
    const selects = [...(input.selects ?? [])]
    const inserted = [...(input.inserted ?? [])]
    const capturedInserts: unknown[] = []
    const chain = (result: unknown[]) => {
        const query = {
            from: () => query,
            innerJoin: () => query,
            where: () => query,
            orderBy: () => query,
            limit: () => Promise.resolve(result),
        }
        return query
    }
    const db = {
        select: () => chain(selects.shift() ?? []),
        insert: () => ({
            values: (values: unknown) => {
                capturedInserts.push(values)
                const row = inserted.shift()
                const returnResult = row === undefined ? [] : [row]
                return {
                    onConflictDoNothing: () => ({
                        returning: () => Promise.resolve(returnResult),
                    }),
                }
            },
        }),
    }
    return {
        database: {
            use: (run: (db: unknown) => Promise<unknown>) =>
                Effect.tryPromise({
                    try: () => run(db),
                    catch: (error) => error,
                }),
        },
        capturedInserts,
    }
}

function run<A>(
    effect: Effect.Effect<A, unknown, any>,
    protection: Record<string, unknown>,
    database: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                PreviewProtectionService,
                protection as never
            ),
            Effect.provideService(FleetDb, database as never)
        ) as Effect.Effect<A>
    )
}

describe('PreviewAdmissionService.evaluate', () => {
    it('refuses a preview when protection cannot be enforced', async () => {
        const reason =
            "preview protection 'token' requires preview access token config and preview route auth middleware (Traefik); not available, so the preview was refused"
        const protection = {
            evaluate: () => Effect.succeed({ decision: 'refuse', reason }),
            getState: () => Effect.succeed(null),
        }
        const decision = await run(
            new PreviewAdmissionService.live().evaluate({
                policy: policy({ protection: 'token' }),
                preview: makePreview(),
                service: linkedService,
                event,
            }),
            protection,
            {}
        )
        expect(decision).toEqual({ decision: 'refuse', reason })
    })

    it('allows when protection is enforced and approval is not required', async () => {
        const protection = {
            evaluate: () => Effect.succeed({ decision: 'allow', reason: null }),
            getState: () => Effect.succeed(null),
        }
        const decision = await run(
            new PreviewAdmissionService.live().evaluate({
                policy: policy({ approval: false }),
                preview: makePreview(),
                service: linkedService,
                event,
            }),
            protection,
            {}
        )
        expect(decision).toEqual({ decision: 'allow' })
    })

    it('allows when the head commit has an approved approval', async () => {
        const protection = {
            evaluate: () => Effect.succeed({ decision: 'allow', reason: null }),
            getState: () => Effect.succeed(null),
        }
        const fake = fakeDb({ selects: [[{ status: 'approved' }]] })
        const decision = await run(
            new PreviewAdmissionService.live().evaluate({
                policy: policy({ approval: true }),
                preview: makePreview(),
                service: linkedService,
                event,
            }),
            protection,
            fake.database
        )
        expect(decision).toEqual({ decision: 'allow' })
    })

    it('refuses when the head commit approval was rejected', async () => {
        const protection = {
            evaluate: () => Effect.succeed({ decision: 'allow', reason: null }),
            getState: () => Effect.succeed(null),
        }
        const fake = fakeDb({ selects: [[{ status: 'rejected' }]] })
        const decision = await run(
            new PreviewAdmissionService.live().evaluate({
                policy: policy({ approval: true }),
                preview: makePreview(),
                service: linkedService,
                event,
            }),
            protection,
            fake.database
        )
        expect(decision).toEqual({
            decision: 'refuse',
            reason: 'approval_rejected',
        })
    })

    it('creates one pending approval and awaits it when approval is required', async () => {
        const protection = {
            evaluate: () => Effect.succeed({ decision: 'allow', reason: null }),
            getState: () => Effect.succeed(null),
        }
        const fake = fakeDb({
            selects: [[], []],
            inserted: [{ id: 'approval-1' }],
        })
        const decision = await run(
            new PreviewAdmissionService.live().evaluate({
                policy: policy({ approval: true }),
                preview: makePreview(),
                service: linkedService,
                event,
            }),
            protection,
            fake.database
        )
        expect(decision).toEqual({
            decision: 'awaiting_approval',
            approvalId: 'approval-1',
            reason: 'awaiting_approval',
        })
        expect(fake.capturedInserts[0]).toMatchObject({
            previewId: '11111111-1111-4111-8111-111111111111',
            projectId: '33333333-3333-4333-8333-333333333333',
            serviceId: '22222222-2222-4222-8222-222222222222',
            status: 'pending',
            requestedBy: 'system:preview-lifecycle',
            requestedDeliveryId: 'delivery-1',
            headSha: 'head-sha',
            pullRequestNumber: 7,
        })
    })

    it('awaits an existing pending approval instead of opening a second one', async () => {
        const protection = {
            evaluate: () => Effect.succeed({ decision: 'allow', reason: null }),
            getState: () => Effect.succeed(null),
        }
        const fake = fakeDb({
            selects: [[{ status: 'pending', id: 'approval-1' }]],
        })
        const decision = await run(
            new PreviewAdmissionService.live().evaluate({
                policy: policy({ approval: true }),
                preview: makePreview(),
                service: linkedService,
                event,
            }),
            protection,
            fake.database
        )
        expect(decision).toEqual({
            decision: 'awaiting_approval',
            approvalId: 'approval-1',
            reason: 'awaiting_approval',
        })
        expect(fake.capturedInserts).toHaveLength(0)
    })
})
