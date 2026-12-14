import { Effect, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DeploymentWindowQuery } from '@deployer/runtime-contracts/modules/deployment/window'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { DeploymentWindowService } from './deployment-window.service'

const DAY_MS = 24 * 60 * 60 * 1_000

const query = (
    overrides: Partial<DeploymentWindowQuery> = {}
): DeploymentWindowQuery => ({
    from: new Date('2026-12-01T00:00:00Z'),
    to: new Date('2026-12-08T00:00:00Z'),
    groupBy: 'status',
    markerLimit: 300,
    ...overrides,
})

/**
 * The fake port throws if a query reaches it. Every test below either fails
 * validation (and never touches the database) or proves validation passed by
 * failing on the port instead.
 */
const summary = (input: DeploymentWindowQuery) =>
    Effect.runPromise(
        Effect.result(new DeploymentWindowService.live().summary(input)).pipe(
            Effect.provideService(DatabasePort, { db: {} as never })
        )
    )

describe('DeploymentWindowService.summary', () => {
    it('refuses a window that ends before it starts', async () => {
        const result = await summary(
            query({
                from: new Date('2026-12-08T00:00:00Z'),
                to: new Date('2026-12-01T00:00:00Z'),
            })
        )

        expect(Result.isFailure(result)).toBe(true)
        if (Result.isFailure(result)) {
            expect(result.failure).toBeInstanceOf(RuntimeInvalid)
            expect((result.failure as RuntimeInvalid).reason).toContain(
                'ends before it starts'
            )
        }
    })

    it('refuses a window longer than 366 days', async () => {
        const from = new Date('2025-01-01T00:00:00Z')
        const result = await summary(
            query({ from, to: new Date(from.getTime() + 367 * DAY_MS) })
        )

        expect(Result.isFailure(result)).toBe(true)
        if (Result.isFailure(result)) {
            expect(result.failure).toBeInstanceOf(RuntimeInvalid)
            expect((result.failure as RuntimeInvalid).reason).toContain(
                'longer than 366 days'
            )
        }
    })

    it('accepts a window of exactly 366 days and a single instant', async () => {
        const from = new Date('2025-01-01T00:00:00Z')
        for (const input of [
            query({ from, to: new Date(from.getTime() + 366 * DAY_MS) }),
            query({ from, to: from }),
        ]) {
            const result = await summary(input)
            // Validation passed: the only failure left is the fake port.
            expect(Result.isFailure(result)).toBe(true)
            if (Result.isFailure(result)) {
                expect(result.failure).not.toBeInstanceOf(RuntimeInvalid)
            }
        }
    })
})
