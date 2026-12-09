import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    toFeatureFlagSnapshot,
    type FeatureFlagEventRecord,
    type FeatureFlagRecord,
} from '../feature-flag.model'
import {
    FeatureFlagRepository,
    type FeatureFlagEventAppend,
    type FeatureFlagFilter,
    type FeatureFlagPatch,
    type FeatureFlagRepositoryShape,
    type NewFeatureFlagRecord,
} from '../repositories/feature-flag.repository'

import { FeatureFlagService } from './feature-flag.service'

const FLAG_ID = '11111111-1111-4111-8111-111111111111'

const record = (
    overrides: Partial<FeatureFlagRecord> = {}
): FeatureFlagRecord => ({
    id: FLAG_ID,
    key: 'checkout.v2',
    name: 'Checkout v2',
    description: '',
    kind: 'boolean',
    value: true,
    enabled: true,
    scopeKind: 'platform',
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    rowVersion: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

/**
 * An in-memory stand-in that applies the same patch/version semantics the SQL
 * does. It records the audit rows the service asks for, so the spec can prove
 * the event is appended with the right action and snapshots.
 */
function makeRepository(seed: readonly FeatureFlagRecord[] = []) {
    const rows: FeatureFlagRecord[] = [...seed]
    const events: FeatureFlagEventRecord[] = []
    let eventSequence = 0

    const appendEvent = (
        flagId: string,
        event: FeatureFlagEventAppend,
        before: FeatureFlagRecord | null,
        after: FeatureFlagRecord | null
    ) => {
        eventSequence += 1
        events.push({
            id: `00000000-0000-4000-8000-${String(eventSequence).padStart(12, '0')}`,
            flagId,
            action: event.action,
            actorId: event.actorId,
            before: before === null ? null : toFeatureFlagSnapshot(before),
            after: after === null ? null : toFeatureFlagSnapshot(after),
            note: event.note,
            createdAt: '2026-12-02T00:00:00.000Z',
        })
    }

    const insert = vi.fn(
        (
            input: NewFeatureFlagRecord,
            event: FeatureFlagEventAppend
        ): Effect.Effect<FeatureFlagRecord> => {
            const inserted = record({
                id: '22222222-2222-4222-8222-222222222222',
                key: input.key,
                name: input.name,
                description: input.description,
                kind: input.kind,
                value: input.value,
                enabled: input.enabled,
                scopeKind: input.scopeKind,
                scopeRef: input.scopeRef,
                projectId: input.projectId,
                environmentId: input.environmentId,
                serviceId: input.serviceId,
                priority: input.priority,
                rolloutPercentage: input.rolloutPercentage,
                createdBy: input.createdBy,
                updatedBy: input.createdBy,
            })
            rows.push(inserted)
            appendEvent(inserted.id, event, null, inserted)
            return Effect.succeed(inserted)
        }
    )

    const update = vi.fn(
        (
            id: string,
            patch: FeatureFlagPatch,
            expectedRowVersion: number,
            event: FeatureFlagEventAppend
        ): Effect.Effect<FeatureFlagRecord | null> => {
            const index = rows.findIndex((candidate) => candidate.id === id)
            const current = rows[index]
            if (current === undefined) return Effect.succeed(null)
            if (current.rowVersion !== expectedRowVersion) {
                return Effect.succeed(null)
            }
            const next: FeatureFlagRecord = {
                ...current,
                ...(patch.name === undefined ? {} : { name: patch.name }),
                ...(patch.description === undefined
                    ? {}
                    : { description: patch.description }),
                ...(patch.kind === undefined ? {} : { kind: patch.kind }),
                ...(patch.value === undefined ? {} : { value: patch.value }),
                ...(patch.enabled === undefined
                    ? {}
                    : { enabled: patch.enabled }),
                ...(patch.scopeKind === undefined
                    ? {}
                    : { scopeKind: patch.scopeKind }),
                ...(patch.scopeRef === undefined
                    ? {}
                    : { scopeRef: patch.scopeRef }),
                ...(patch.projectId === undefined
                    ? {}
                    : { projectId: patch.projectId }),
                ...(patch.environmentId === undefined
                    ? {}
                    : { environmentId: patch.environmentId }),
                ...(patch.serviceId === undefined
                    ? {}
                    : { serviceId: patch.serviceId }),
                ...(patch.priority === undefined
                    ? {}
                    : { priority: patch.priority }),
                ...(patch.rolloutPercentage === undefined
                    ? {}
                    : { rolloutPercentage: patch.rolloutPercentage }),
                rowVersion: current.rowVersion + 1,
                updatedAt: '2026-12-02T00:00:00.000Z',
            }
            rows[index] = next
            appendEvent(id, event, current, next)
            return Effect.succeed(next)
        }
    )

    const remove = vi.fn(
        (
            id: string,
            expectedRowVersion: number,
            event: FeatureFlagEventAppend
        ): Effect.Effect<boolean> => {
            const index = rows.findIndex((candidate) => candidate.id === id)
            const current = rows[index]
            if (current === undefined) return Effect.succeed(false)
            if (current.rowVersion !== expectedRowVersion) {
                return Effect.succeed(false)
            }
            rows.splice(index, 1)
            appendEvent(id, event, current, null)
            return Effect.succeed(true)
        }
    )

    const matches = (candidate: FeatureFlagRecord, filter: FeatureFlagFilter) =>
        (filter.scopeKind === undefined ||
            candidate.scopeKind === filter.scopeKind) &&
        (filter.projectId === undefined ||
            candidate.projectId === filter.projectId) &&
        (filter.environmentId === undefined ||
            candidate.environmentId === filter.environmentId) &&
        (filter.serviceId === undefined ||
            candidate.serviceId === filter.serviceId)

    const repository: FeatureFlagRepositoryShape = {
        list: vi.fn((filter: FeatureFlagFilter) =>
            Effect.succeed(
                rows.filter((candidate) => matches(candidate, filter))
            )
        ),
        findById: vi.fn((id: string) =>
            Effect.succeed(
                rows.find((candidate) => candidate.id === id) ?? null
            )
        ),
        findByKey: vi.fn((key: string) =>
            Effect.succeed(rows.filter((candidate) => candidate.key === key))
        ),
        findByScope: vi.fn((key: string, scopeKind: string, scopeRef: string) =>
            Effect.succeed(
                rows.find(
                    (candidate) =>
                        candidate.key === key &&
                        candidate.scopeKind === scopeKind &&
                        candidate.scopeRef === scopeRef
                ) ?? null
            )
        ),
        insert,
        update,
        remove,
        listEvents: vi.fn((flagId: string) =>
            Effect.succeed(events.filter((event) => event.flagId === flagId))
        ),
    }

    return { repository, rows, events, insert, update, remove }
}

function makeService(repository: FeatureFlagRepositoryShape) {
    const service = new FeatureFlagService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, FeatureFlagRepository | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    FeatureFlagRepository,
                    repository as never
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return { service, run }
}

describe('FeatureFlagService.create', () => {
    it('refuses a key already used at the same scope', async () => {
        const { repository, insert } = makeRepository([record()])
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.create('user-1', {
                    key: 'checkout.v2',
                    name: 'Another checkout flag',
                    kind: 'boolean',
                    value: false,
                    scopeKind: 'platform',
                })
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagKeyTakenError' })
        expect(insert).not.toHaveBeenCalled()
    })

    it('stamps the derived scope ref and appends a created event', async () => {
        const { repository, events } = makeRepository()
        const { service, run } = makeService(repository)

        const created = await run(
            service.create('user-1', {
                key: 'checkout.v3',
                name: 'Checkout v3',
                kind: 'boolean',
                value: true,
                scopeKind: 'platform',
            })
        )

        expect(created.scopeRef).toBe('platform')
        expect(created.rowVersion).toBe(1)
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            action: 'created',
            actorId: 'user-1',
            before: null,
        })
        expect(events[0]?.after?.key).toBe('checkout.v3')
    })

    it('refuses a scope whose target id is missing', async () => {
        const { repository, insert } = makeRepository()
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.create('user-1', {
                    key: 'checkout.v4',
                    name: 'Checkout v4',
                    kind: 'boolean',
                    value: true,
                    scopeKind: 'project',
                })
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagInvalidError' })
        expect(insert).not.toHaveBeenCalled()
    })
})

describe('FeatureFlagService.update', () => {
    it('refuses a stale rowVersion instead of overwriting', async () => {
        const { repository, update, events } = makeRepository([record()])
        const { service, run } = makeService(repository)

        await expect(
            run(
                service.update('user-1', FLAG_ID, {
                    value: false,
                    rowVersion: 9,
                })
            )
        ).rejects.toMatchObject({ _tag: 'FeatureFlagStaleError' })
        expect(update).toHaveBeenCalledWith(
            FLAG_ID,
            expect.anything(),
            9,
            expect.anything()
        )
        expect(events).toHaveLength(0)
    })

    it('appends a value_changed event with before/after snapshots', async () => {
        const { repository, events } = makeRepository([record()])
        const { service, run } = makeService(repository)

        const updated = await run(
            service.update('user-2', FLAG_ID, {
                value: false,
                rowVersion: 1,
                note: 'Kill it for the launch',
            })
        )

        expect(updated.value).toBe(false)
        expect(updated.rowVersion).toBe(2)
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            action: 'value_changed',
            actorId: 'user-2',
            note: 'Kill it for the launch',
        })
        expect(events[0]?.before?.value).toBe(true)
        expect(events[0]?.after?.value).toBe(false)
    })

    it('records enabled/disabled as its own action', async () => {
        const { repository, events } = makeRepository([record()])
        const { service, run } = makeService(repository)

        await run(
            service.update('user-1', FLAG_ID, {
                enabled: false,
                rowVersion: 1,
            })
        )

        expect(events[0]?.action).toBe('disabled')
        expect(events[0]?.after?.enabled).toBe(false)
    })
})

describe('FeatureFlagService.evaluate', () => {
    it('returns the caller fallback for an unknown key', async () => {
        const { repository } = makeRepository()
        const { service, run } = makeService(repository)

        const evaluation = await run(
            service.evaluate('missing.key', {}, 'the fallback')
        )

        expect(evaluation).toMatchObject({
            key: 'missing.key',
            value: 'the fallback',
            kind: 'string',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        })
    })

    it('honours a disabled row as a kill switch and keeps the fallback', async () => {
        const { repository } = makeRepository([
            record({ enabled: false, value: true }),
        ])
        const { service, run } = makeService(repository)

        const evaluation = await run(service.evaluate('checkout.v2', {}, false))

        expect(evaluation).toMatchObject({
            reason: 'disabled',
            source: 'fallback',
            value: false,
            flagId: FLAG_ID,
            scopeKind: 'platform',
        })
    })
})

describe('FeatureFlagService.remove', () => {
    it('deletes the flag and keeps a deleted audit event', async () => {
        const { repository, rows, events } = makeRepository([record()])
        const { service, run } = makeService(repository)

        const result = await run(
            service.remove('user-1', FLAG_ID, { rowVersion: 1 })
        )

        expect(result).toEqual({ deleted: true })
        expect(rows).toHaveLength(0)
        expect(events).toHaveLength(1)
        const deletedEvent = events[0]
        expect(deletedEvent?.action).toBe('deleted')
        expect(deletedEvent?.before?.key).toBe('checkout.v2')
        expect(deletedEvent?.after).toBeNull()
    })

    it('refuses a stale delete and leaves the row', async () => {
        const { repository, rows, events } = makeRepository([record()])
        const { service, run } = makeService(repository)

        await expect(
            run(service.remove('user-1', FLAG_ID, { rowVersion: 9 }))
        ).rejects.toMatchObject({ _tag: 'FeatureFlagStaleError' })
        expect(rows).toHaveLength(1)
        expect(events).toHaveLength(0)
    })
})
