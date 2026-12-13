import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { DeclarativePlanRepository } from '../repositories/declarative-plan.repository'

import { DeclarativePlanServiceImpl } from './declarative-plan.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'

describe('DeclarativePlanService.history', () => {
    it('redacts stored change values and drops malformed entries', async () => {
        const repository = {
            list: vi.fn(() =>
                Effect.succeed({
                    total: 1,
                    items: [
                        {
                            id: '55555555-5555-4555-8555-555555555555',
                            projectId: PROJECT_ID,
                            operation: 'apply',
                            status: 'applied',
                            actorId: 'user-1',
                            actorName: 'Ada',
                            manifestHash: 'manifest-hash',
                            planHash: 'plan-hash',
                            expectedPlanHash: 'plan-hash',
                            summary: { create: 1 },
                            changes: [
                                {
                                    entity: 'service',
                                    name: 'api',
                                    action: 'update',
                                    fields: [
                                        { field: 'port', from: 80, to: 8080 },
                                    ],
                                },
                                {
                                    entity: 'not-an-entity',
                                    name: 'bogus',
                                    action: 'update',
                                    fields: [],
                                },
                            ],
                            diagnostics: [
                                {
                                    path: 'services.api',
                                    code: 'drift',
                                    message: 'live state differs',
                                    severity: 'info',
                                },
                                { nope: true },
                            ],
                            secretReferences: [
                                {
                                    name: 'api-key',
                                    ref: 'secret://api-key',
                                    hash: 'abc123',
                                    present: true,
                                },
                                {
                                    name: 'NOT A NAME',
                                    ref: 'secret://NOT A NAME',
                                    hash: null,
                                    present: false,
                                },
                            ],
                            createdAt: '2024-01-01T00:00:00.000Z',
                        },
                    ],
                })
            ),
        }

        const service = new DeclarativePlanServiceImpl()
        const page = await Effect.runPromise(
            service.history(PROJECT_ID, { limit: 20, offset: 0 }).pipe(
                Effect.provideService(
                    DeclarativePlanRepository,
                    repository as unknown as typeof DeclarativePlanRepository.live
                ),
                // Named only by the repository's shape; it is faked here.
                Effect.provideService(DatabasePort, { db: {} as never })
            )
        )

        expect(page.total).toBe(1)
        expect(page.items).toHaveLength(1)
        const [entry] = page.items
        expect(entry?.summary).toEqual({
            create: 1,
            update: 0,
            unchanged: 0,
            remove: 0,
            manual: 0,
            errors: 0,
        })
        // Stored from/to never pass through; malformed rows are dropped.
        expect(entry?.changes).toEqual([
            {
                entity: 'service',
                name: 'api',
                action: 'update',
                fields: [{ field: 'port', from: null, to: null }],
            },
        ])
        expect(entry?.diagnostics).toEqual([
            {
                path: 'services.api',
                code: 'drift',
                message: 'live state differs',
                severity: 'info',
            },
        ])
        expect(entry?.secretReferences).toEqual([
            {
                name: 'api-key',
                ref: 'secret://api-key',
                hash: 'abc123',
                present: true,
            },
        ])
        expect(JSON.stringify(page)).not.toContain('8080')
    })
})
