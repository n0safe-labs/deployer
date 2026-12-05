import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    PlatformAuditListQuery,
    PlatformAuditVerifyQuery,
} from '@deployer/bff-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    PlatformAuditRepository,
    type PlatformAuditRepositoryShape,
    type PlatformAuditRow,
    type NewPlatformAuditRow,
} from '../repositories/platform-audit.repository'

import {
    PlatformAuditService,
    type PlatformAuditEventInput,
} from './platform-audit.service'

/** A repository with the same append/list/window contract, held in memory for the chain tests. */
class MemoryPlatformAuditRepository implements PlatformAuditRepositoryShape {
    readonly rows: PlatformAuditRow[] = []
    lastListQuery: PlatformAuditListQuery | null = null

    append(
        build: (prevHash: string | null) => NewPlatformAuditRow
    ): ReturnType<PlatformAuditRepositoryShape['append']> {
        return Effect.sync(() => {
            const previous = this.rows[this.rows.length - 1]
            const next = build(previous?.hash ?? null)
            const row = {
                id: (previous?.id ?? 0) + 1,
                occurredAt: next.occurredAt ?? new Date(),
                actorUserId: next.actorUserId ?? null,
                actorLabel: next.actorLabel,
                action: next.action,
                resourceType: next.resourceType,
                resourceId: next.resourceId ?? null,
                projectId: next.projectId ?? null,
                serviceId: next.serviceId ?? null,
                summary: next.summary,
                metadata: next.metadata ?? {},
                ip: next.ip ?? null,
                userAgent: next.userAgent ?? null,
                prevHash: next.prevHash ?? null,
                hash: typeof next.hash === 'string' ? next.hash : '',
            } satisfies PlatformAuditRow
            this.rows.push(row)
            return row
        })
    }

    list(
        query: PlatformAuditListQuery
    ): ReturnType<PlatformAuditRepositoryShape['list']> {
        this.lastListQuery = query
        return Effect.sync(() => {
            const text = query.text?.toLowerCase() ?? ''
            const matching = this.rows
                .filter(
                    (row) =>
                        query.beforeId === undefined || row.id < query.beforeId
                )
                .filter(
                    (row) =>
                        query.action === undefined ||
                        query.action === '' ||
                        row.action === query.action
                )
                .filter(
                    (row) =>
                        query.actorUserId === undefined ||
                        query.actorUserId === '' ||
                        row.actorUserId === query.actorUserId
                )
                .filter(
                    (row) =>
                        query.resourceType === undefined ||
                        query.resourceType === '' ||
                        row.resourceType === query.resourceType
                )
                .filter(
                    (row) =>
                        query.projectId === undefined ||
                        query.projectId === '' ||
                        row.projectId === query.projectId
                )
                .filter(
                    (row) =>
                        query.serviceId === undefined ||
                        query.serviceId === '' ||
                        row.serviceId === query.serviceId
                )
                .filter(
                    (row) =>
                        text === '' ||
                        `${row.action} ${row.actorLabel} ${row.summary} ${row.resourceId ?? ''}`
                            .toLowerCase()
                            .includes(text)
                )
                .sort((a, b) => b.id - a.id)
            const hasMore = matching.length > query.limit
            return {
                rows: matching.slice(0, query.limit),
                hasMore,
            }
        })
    }

    exportRows(input: {
        query: Omit<PlatformAuditListQuery, 'beforeId' | 'limit'>
        limit: number
    }): ReturnType<PlatformAuditRepositoryShape['exportRows']> {
        return Effect.sync(() => {
            const text = input.query.text?.toLowerCase() ?? ''
            const matching = this.rows
                .filter(
                    (row) =>
                        input.query.action === undefined ||
                        input.query.action === '' ||
                        row.action === input.query.action
                )
                .filter(
                    (row) =>
                        input.query.actorUserId === undefined ||
                        input.query.actorUserId === '' ||
                        row.actorUserId === input.query.actorUserId
                )
                .filter(
                    (row) =>
                        input.query.resourceType === undefined ||
                        input.query.resourceType === '' ||
                        row.resourceType === input.query.resourceType
                )
                .filter(
                    (row) =>
                        input.query.projectId === undefined ||
                        input.query.projectId === '' ||
                        row.projectId === input.query.projectId
                )
                .filter(
                    (row) =>
                        input.query.serviceId === undefined ||
                        input.query.serviceId === '' ||
                        row.serviceId === input.query.serviceId
                )
                .filter(
                    (row) =>
                        text === '' ||
                        `${row.action} ${row.actorLabel} ${row.summary} ${row.resourceId ?? ''}`
                            .toLowerCase()
                            .includes(text)
                )
                .sort((a, b) => a.id - b.id)
            return {
                rows: matching.slice(0, input.limit),
                truncated: matching.length > input.limit,
            }
        })
    }

    window(input: {
        fromId?: number
        toId?: number
        limit: number
    }): ReturnType<PlatformAuditRepositoryShape['window']> {
        return Effect.sync(() => {
            const ascending = [...this.rows].sort((a, b) => a.id - b.id)
            const bounded = ascending.filter(
                (row) =>
                    (input.fromId === undefined || row.id >= input.fromId) &&
                    (input.toId === undefined || row.id <= input.toId)
            )
            const rows =
                input.fromId === undefined
                    ? bounded.slice(-input.limit)
                    : bounded.slice(0, input.limit)
            const first = rows[0]
            const predecessor =
                first === undefined
                    ? null
                    : (ascending.filter((row) => row.id < first.id).at(-1)
                          ?.hash ?? null)
            return { rows, predecessorHash: predecessor }
        })
    }
}

const event = (
    patch: Partial<PlatformAuditEventInput> = {}
): PlatformAuditEventInput => ({
    actorUserId: 'user-1',
    actorLabel: 'Ada Lovelace',
    action: 'service.create',
    resourceType: 'service',
    resourceId: 'svc-1',
    serviceId: 'svc-1',
    summary: 'Created a service',
    metadata: { method: 'POST', path: '/services', status: 200 },
    occurredAt: new Date('2026-12-03T10:00:00.000Z'),
    ...patch,
})

function harness() {
    const repository = new MemoryPlatformAuditRepository()
    const service = new PlatformAuditService.live()
    const run = <A>(effect: Effect.Effect<A, unknown>) =>
        Effect.runPromise(effect)
    const provide = <A, E>(
        effect: Effect.Effect<A, E, PlatformAuditRepository | DatabasePort>
    ) =>
        run(
            effect.pipe(
                Effect.provideService(PlatformAuditRepository, repository),
                Effect.provideService(DatabasePort, {
                    db: null as never,
                })
            )
        )
    return { repository, service, provide }
}

describe('the platform audit hash chain', () => {
    it('links each event to the previous hash and verifies an intact window', async () => {
        const { repository, service, provide } = harness()

        const first = await provide(service.append(event()))
        const second = await provide(
            service.append(
                event({
                    action: 'service.update',
                    summary: 'Changed a service',
                })
            )
        )
        const third = await provide(
            service.append(
                event({
                    action: 'deploy.trigger',
                    resourceType: 'deployment',
                    resourceId: 'rel-1',
                    summary: 'Triggered a release',
                })
            )
        )

        expect(first.prevHash).toBeNull()
        expect(second.prevHash).toBe(first.hash)
        expect(third.prevHash).toBe(second.hash)
        expect(new Set([first.hash, second.hash, third.hash]).size).toBe(3)

        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )
        expect(verification).toEqual({
            checked: 3,
            ok: true,
            broken: null,
        })
        expect(repository.rows).toHaveLength(3)
    })

    it('names the edited event when a stored field no longer matches its hash', async () => {
        const { repository, service, provide } = harness()
        await provide(
            service.append(
                event({ occurredAt: new Date('2026-12-03T10:00:00Z') })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.delete',
                    summary: 'Deleted a service',
                    occurredAt: new Date('2026-12-03T10:01:00Z'),
                })
            )
        )

        const stored = repository.rows[1]
        if (stored === undefined) throw new Error('expected a stored row')
        repository.rows[1] = { ...stored, summary: 'Rewritten by an attacker' }

        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )

        expect(verification.ok).toBe(false)
        expect(verification.checked).toBe(2)
        expect(verification.broken).toEqual({
            id: stored.id,
            occurredAt: '2026-12-03T10:01:00.000Z',
            action: 'service.delete',
            reason: 'hash-mismatch',
        })
    })

    it('names the event after a deleted row: its prev_hash points into the gap', async () => {
        const { repository, service, provide } = harness()
        await provide(
            service.append(
                event({ occurredAt: new Date('2026-12-03T10:00:00Z') })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.update',
                    occurredAt: new Date('2026-12-03T10:01:00Z'),
                })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.delete',
                    occurredAt: new Date('2026-12-03T10:02:00Z'),
                })
            )
        )

        repository.rows.splice(1, 1)
        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )

        expect(verification.ok).toBe(false)
        expect(verification.broken).toMatchObject({
            id: 3,
            action: 'service.delete',
            reason: 'prev-hash-mismatch',
        })
    })

    it('reports a missing chain start when the first scoped row claims a predecessor', async () => {
        const { repository, service, provide } = harness()
        await provide(service.append(event()))
        await provide(service.append(event({ action: 'service.update' })))

        repository.rows.splice(0, 1)
        const verification = await provide(
            service.verify({ limit: 100 } satisfies PlatformAuditVerifyQuery)
        )

        expect(verification.ok).toBe(false)
        expect(verification.broken).toMatchObject({
            id: 2,
            reason: 'missing-chain-start',
        })
    })
})

describe('the platform audit listing', () => {
    it('forwards every filter and pages with the id cursor', async () => {
        const { repository, service, provide } = harness()
        for (let index = 0; index < 4; index += 1) {
            await provide(
                service.append(
                    event({
                        action: index < 2 ? 'service.update' : 'deploy.trigger',
                        actorUserId: index === 0 ? 'user-2' : 'user-1',
                        resourceType: index < 2 ? 'service' : 'deployment',
                        serviceId: 'svc-1',
                        summary: `Event ${String(index)}`,
                        occurredAt: new Date(
                            `2026-12-03T10:0${String(index)}:00.000Z`
                        ),
                    })
                )
            )
        }

        const first = await provide(
            service.list({
                actorUserId: 'user-1',
                action: 'deploy.trigger',
                resourceType: 'deployment',
                serviceId: 'svc-1',
                text: 'Event',
                limit: 2,
            } satisfies PlatformAuditListQuery)
        )

        expect(repository.lastListQuery).toMatchObject({
            actorUserId: 'user-1',
            action: 'deploy.trigger',
            resourceType: 'deployment',
            serviceId: 'svc-1',
            text: 'Event',
            limit: 2,
        })
        // The fake applies the same filters; only the two deploy events belong to user-1.
        expect(first.items).toHaveLength(2)
        expect(first.hasMore).toBe(false)
        expect(first.nextCursor).toBeNull()
        expect(first.items.map((row) => row.id)).toEqual([4, 3])
    })

    it('continues older than nextCursor without repeating the boundary row', async () => {
        const { service, provide } = harness()
        for (let index = 0; index < 3; index += 1) {
            await provide(
                service.append(
                    event({
                        summary: `Event ${String(index)}`,
                        occurredAt: new Date(
                            `2026-12-03T10:0${String(index)}:00.000Z`
                        ),
                    })
                )
            )
        }

        const first = await provide(
            service.list({ limit: 2 } satisfies PlatformAuditListQuery)
        )
        expect(first.items.map((row) => row.id)).toEqual([3, 2])
        expect(first.nextCursor).toBe(2)
        expect(first.hasMore).toBe(true)

        const second = await provide(
            service.list({
                beforeId: first.nextCursor ?? undefined,
                limit: 2,
            } satisfies PlatformAuditListQuery)
        )
        expect(second.items.map((row) => row.id)).toEqual([1])
        expect(second.hasMore).toBe(false)
        expect(second.nextCursor).toBeNull()
    })
})

describe('the platform audit export', () => {
    it('renders NDJSON oldest-first with a chain manifest and the applied filters', async () => {
        const { service, provide } = harness()
        await provide(
            service.append(
                event({
                    summary: 'Created a service',
                    occurredAt: new Date('2026-12-03T10:00:00.000Z'),
                })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'service.update',
                    summary: 'Changed a service',
                    occurredAt: new Date('2026-12-03T10:01:00.000Z'),
                })
            )
        )
        await provide(
            service.append(
                event({
                    action: 'deploy.trigger',
                    resourceType: 'deployment',
                    resourceId: 'rel-1',
                    serviceId: 'svc-1',
                    summary: 'Triggered a release',
                    occurredAt: new Date('2026-12-03T10:02:00.000Z'),
                })
            )
        )

        const exported = await provide(
            service.export({
                format: 'ndjson',
                action: 'service.update',
                limit: 100,
            })
        )

        expect(exported.filename).toMatch(
            /^platform-audit-.*\.ndjson$/
        )
        expect(exported.mediaType).toBe(
            'application/x-ndjson; charset=utf-8'
        )
        const lines = exported.text.trim().split('\n')
        expect(lines).toHaveLength(1)
        expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
            id: 2,
            action: 'service.update',
            summary: 'Changed a service',
        })
        expect(exported.manifest).toMatchObject({
            format: 'ndjson',
            count: 1,
            truncated: false,
            filters: { action: 'service.update' },
            first: { id: 2 },
            last: { id: 2 },
        })
        expect(exported.manifest.first?.hash).toHaveLength(64)
        expect(exported.manifest.last?.hash).toBe(
            exported.manifest.first?.hash
        )
    })

    it('escapes CSV cells, keeps the header and reports truncation', async () => {
        const { service, provide } = harness()
        await provide(
            service.append(
                event({
                    summary: 'Broke "quoted", comma\nand newline',
                })
            )
        )
        await provide(
            service.append(event({ action: 'service.update' }))
        )

        const exported = await provide(
            service.export({ format: 'csv', limit: 1 })
        )

        expect(exported.filename).toMatch(/^platform-audit-.*\.csv$/)
        expect(exported.mediaType).toBe('text/csv; charset=utf-8')
        expect(exported.text.split('\r\n')[0]).toContain('hash')
        expect(exported.text).toContain(
            '"Broke ""quoted"", comma\nand newline"'
        )
        expect(exported.manifest).toMatchObject({
            format: 'csv',
            count: 1,
            truncated: true,
            first: { id: 1 },
            last: { id: 1 },
        })
    })

    it('returns an empty file with a null first/last when nothing matches', async () => {
        const { service, provide } = harness()
        const exported = await provide(
            service.export({ format: 'ndjson', action: 'missing', limit: 10 })
        )
        expect(exported.text).toBe('\n')
        expect(exported.manifest).toMatchObject({
            count: 0,
            truncated: false,
            first: null,
            last: null,
        })
    })
})
