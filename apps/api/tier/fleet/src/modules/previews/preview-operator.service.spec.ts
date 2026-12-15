import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { PreviewOperatorActionRow } from '@deployer/schema/global/platform/preview-environment'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

import {
    recordOperatorAction,
    toPreviewOperatorActionView,
} from './preview-operator.service'

describe('toPreviewOperatorActionView', () => {
    it('serializes the action ledger row', () => {
        const row: PreviewOperatorActionRow = {
            id: 'action-1',
            previewId: 'preview-1',
            projectId: 'project-1',
            serviceId: 'service-1',
            action: 'extend',
            actorId: 'actor-1',
            outcome: 'succeeded',
            reason: null,
            detail: { hours: 24 },
            createdAt: new Date('2026-01-01T00:00:00Z'),
        }
        expect(toPreviewOperatorActionView(row)).toEqual({
            id: 'action-1',
            previewId: 'preview-1',
            projectId: 'project-1',
            serviceId: 'service-1',
            action: 'extend',
            actorId: 'actor-1',
            outcome: 'succeeded',
            reason: null,
            detail: { hours: 24 },
            createdAt: '2026-01-01T00:00:00.000Z',
        })
    })
})

describe('recordOperatorAction', () => {
    it('writes the ledger row through FleetDb', async () => {
        let captured: Record<string, unknown> | null = null
        const fakeDb = {
            use: (run: (db: unknown) => Promise<unknown>) =>
                Effect.tryPromise({
                    try: () =>
                        run({
                            insert: () => ({
                                values: async (
                                    values: Record<string, unknown>
                                ) => {
                                    captured = values
                                },
                            }),
                        }),
                    catch: (error) => error,
                }),
        }
        await Effect.runPromise(
            recordOperatorAction({
                previewId: 'preview-1',
                action: 'extend',
                actorId: 'actor-1',
                outcome: 'succeeded',
                detail: { hours: 24 },
            }).pipe(
                Effect.provideService(FleetDb, fakeDb as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(captured).toMatchObject({
            previewId: 'preview-1',
            projectId: null,
            serviceId: null,
            action: 'extend',
            actorId: 'actor-1',
            outcome: 'succeeded',
            reason: null,
            detail: { hours: 24 },
        })
    })

    it('swallows a ledger write failure so the operator result is not masked', async () => {
        const fakeDb = {
            use: () => Effect.fail(new Error('ledger unavailable')),
        }
        await expect(
            Effect.runPromise(
                recordOperatorAction({
                    action: 'retry',
                    actorId: 'actor-1',
                    outcome: 'failed',
                    reason: 'boom',
                }).pipe(
                    Effect.provideService(FleetDb, fakeDb as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
            )
        ).resolves.toBeUndefined()
    })
})
