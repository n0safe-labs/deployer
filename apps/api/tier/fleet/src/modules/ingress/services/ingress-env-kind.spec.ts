import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'
import { FleetInvalid } from '@/core/fleet.errors'

import {
    IngressStore,
    type IngressStoreShape,
} from '../repositories/ingress.repository'

import { envKindProblem, IngressService } from './ingress.service'

const failureOf = async (effect: Effect.Effect<unknown, unknown>) => {
    try {
        await Effect.runPromise(effect)
        return null
    } catch (error) {
        return error
    }
}

function harness() {
    const store = {
        listRoutes: vi.fn(() => Effect.succeed([])),
        findActiveSnapshot: vi.fn(() => Effect.succeed(null)),
        listSnapshots: vi.fn(() => Effect.succeed([])),
        listDefinitions: vi.fn(() => Effect.succeed([])),
        listValuesFor: vi.fn(() => Effect.succeed([])),
        findChain: vi.fn(() => Effect.succeed(null)),
        findDefinition: vi.fn(() => Effect.succeed(null)),
    }
    type Requirements = IngressStore | DatabasePort | FleetDb
    const provide = <A, E>(
        effect: Effect.Effect<A, E, Requirements>
    ): Effect.Effect<A, E> =>
        Effect.provideService(
            Effect.provideService(
                Effect.provideService(
                    effect,
                    IngressStore,
                    store as unknown as IngressStoreShape
                ),
                DatabasePort,
                { db: {} } as never
            ),
            FleetDb,
            {} as never
        )
    return { store, service: new IngressService.live(), provide }
}

describe('ingress envKind validation', () => {
    it('names the allowed DB enum values in the refusal', () => {
        expect(envKindProblem('production')).toBeNull()
        expect(envKindProblem('staging')).toBeNull()
        expect(envKindProblem('development')).toBeNull()
        expect(envKindProblem('custom')).toBeNull()
        expect(envKindProblem('qa')).toContain('production, staging')
        expect(envKindProblem('qa')).toContain('custom')
    })

    it('refuses an invalid envKind before any store query in publish, preview, compiled, snapshots, previewChain and upsertValue', async () => {
        const { store, service, provide } = harness()

        const publishFailure = await failureOf(
            provide(service.publish({ envKind: 'qa', reason: 'test' }))
        )
        expect(publishFailure).toBeInstanceOf(FleetInvalid)
        expect((publishFailure as FleetInvalid).reason).toContain('qa')
        expect(store.listRoutes).not.toHaveBeenCalled()

        const previewFailure = await failureOf(
            provide(service.preview({ envKind: 'qa' }))
        )
        expect(previewFailure).toBeInstanceOf(FleetInvalid)
        expect(store.listDefinitions).not.toHaveBeenCalled()

        const compiledFailure = await failureOf(provide(service.compiled('qa')))
        expect(compiledFailure).toBeInstanceOf(FleetInvalid)
        expect(store.findActiveSnapshot).not.toHaveBeenCalled()

        const snapshotsFailure = await failureOf(
            provide(service.snapshots({ envKind: 'qa' }))
        )
        expect(snapshotsFailure).toBeInstanceOf(FleetInvalid)
        expect(store.listSnapshots).not.toHaveBeenCalled()

        const chainFailure = await failureOf(
            provide(service.previewChain('chain-1', { envKind: 'qa' }))
        )
        expect(chainFailure).toBeInstanceOf(FleetInvalid)
        expect(store.findChain).not.toHaveBeenCalled()

        const valueFailure = await failureOf(
            provide(
                service.upsertValue('def-1', {
                    scopeKind: 'global',
                    envKind: 'qa',
                    config: {},
                    enforced: false,
                })
            )
        )
        expect(valueFailure).toBeInstanceOf(FleetInvalid)
        expect(store.findDefinition).not.toHaveBeenCalled()
    })
})
