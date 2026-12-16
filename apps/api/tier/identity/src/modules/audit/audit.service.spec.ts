import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    AuditRepository,
    type AuditPage,
    type AuditRepositoryShape,
    type AuditRow,
} from './audit.repository'
import {
    AuditService,
    AUDIT_EXPORT_ROW_LIMIT,
    auditRowsToCsv,
    redactAuditDetail,
} from './audit.service'

const row = (overrides: Partial<AuditRow> = {}): AuditRow => ({
    id: 7,
    action: 'role-change',
    actorId: 'admin-1',
    targetId: 'user-1',
    result: 'success',
    ip: '10.0.0.1',
    userAgent: 'vitest, with a comma',
    detail: { role: 'admin' },
    correlationId: null,
    requestId: null,
    traceparent: null,
    createdAt: new Date('2026-11-03T10:00:00.000Z'),
    ...overrides,
})

const page = (rows: AuditRow[], hasMore = false): AuditPage => ({
    data: rows,
    meta: { limit: 50, hasMore },
})

describe('AuditService', () => {
    const list = vi.fn()
    const listAll = vi.fn()

    beforeEach(() => {
        vi.clearAllMocks()
        list.mockImplementation(() => Effect.succeed(page([row()])))
        listAll.mockImplementation(() => Effect.succeed([row()]))
    })

    /** The service over a fake repository, run as one actor. */
    const run = <A, E>(
        actor: { userId: string; role: string },
        use: (
            audit: AuditService['Service']
        ) => Effect.Effect<A, E, AuditRepository | CurrentActor | DatabasePort>
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const audit = yield* AuditService
            return yield* use(audit)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        AuditService,
                        new AuditService.live({
                            list,
                            listAll,
                            append: () => Effect.void,
                        } satisfies AuditRepositoryShape)
                    ),
                    Layer.succeed(AuditRepository, {
                        list,
                        listAll,
                        append: () => Effect.void,
                    } as AuditRepositoryShape),
                    Layer.succeed(
                        CurrentActor,
                        Actor.user(actor.userId, actor.role)
                    ),
                    Layer.succeed(DatabasePort, {} as never)
                )
            )
        )

    it('lets a reader list the log', async () => {
        const result = await Effect.runPromise(
            run({ userId: 'v1', role: 'viewer' }, (audit) =>
                audit.list({ limit: 50 })
            )
        )

        expect(result.data).toHaveLength(1)
    })

    it('refuses the export to a reader: exporting is its own capability', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run({ userId: 'v1', role: 'viewer' }, (audit) =>
                    audit.export({ limit: 1000 })
                )
            )
        )

        expect(outcome).toBeInstanceOf(ForbiddenError)
        expect(list).not.toHaveBeenCalled()
    })

    it('exports every page, not just the first one', async () => {
        listAll.mockImplementation(() =>
            Effect.succeed([row(), row({ id: 6 })])
        )

        const result = await Effect.runPromise(
            run({ userId: 'a1', role: 'admin' }, (audit) =>
                audit.export({ limit: 2, action: 'role-change' })
            )
        )

        expect(result).toMatchObject({ rows: 2, truncated: false })
        expect(result.csv.split('\n')[0]).toBe(
            'id,createdAt,action,actorId,targetId,result,ip,userAgent,detail'
        )
        expect(result.csv).toContain(',success,')
        expect(listAll).toHaveBeenCalledWith(
            { limit: 2, action: 'role-change' },
            AUDIT_EXPORT_ROW_LIMIT + 1
        )
    })

    it('caps an export and says when more rows remained', async () => {
        listAll.mockImplementation(() =>
            Effect.succeed(
                Array.from({ length: AUDIT_EXPORT_ROW_LIMIT + 1 }, (_, index) =>
                    row({ id: index + 1 })
                )
            )
        )

        const result = await Effect.runPromise(
            run({ userId: 'a1', role: 'admin' }, (audit) =>
                audit.export({ limit: 1000 })
            )
        )

        expect(result).toMatchObject({
            rows: AUDIT_EXPORT_ROW_LIMIT,
            truncated: true,
        })
        expect(result.csv.split('\n')).toHaveLength(AUDIT_EXPORT_ROW_LIMIT + 1)
    })

    it('does not mark an export truncated when it fits exactly at the cap', async () => {
        listAll.mockImplementation(() =>
            Effect.succeed(
                Array.from({ length: AUDIT_EXPORT_ROW_LIMIT }, (_, index) =>
                    row({ id: index + 1 })
                )
            )
        )

        const result = await Effect.runPromise(
            run({ userId: 'a1', role: 'admin' }, (audit) =>
                audit.export({ limit: 1000 })
            )
        )

        expect(result).toMatchObject({
            rows: AUDIT_EXPORT_ROW_LIMIT,
            truncated: false,
        })
        expect(listAll).toHaveBeenCalledWith(
            { limit: 1000 },
            AUDIT_EXPORT_ROW_LIMIT + 1
        )
    })

    it('redacts a sensitive detail key and escapes spreadsheet formulas', () => {
        const csv = auditRowsToCsv([
            row({
                detail: { secret: 'do-not-export', note: 'ordinary' },
                actorId: '+attacker',
            }),
        ])

        expect(csv).not.toContain('do-not-export')
        expect(csv).toContain('[redacted]')
        // A cell that starts with a formula character is inert but still readable.
        expect(csv).toContain(",'+attacker,")
        expect(
            redactAuditDetail({
                apiKey: 'raw',
                nested: { password: 'also-secret' },
                list: ['first', 'second'],
            })
        ).toEqual({
            apiKey: '[redacted]',
            nested: '{…}',
            list: 'first, second',
        })
    })

    it('never lets a failed append escape into the mutation it describes', async () => {
        const service = new AuditService.live({
            list,
            listAll,
            append: () => Effect.die('audit db down'),
        })

        await expect(
            Effect.runPromise(
                Effect.gen(function* () {
                    const audit = yield* AuditService
                    yield* audit.record({ action: 'user-updated' })
                }).pipe(
                    Effect.provideService(AuditService, service),
                    Effect.provideService(DatabasePort, {} as never),
                    Effect.provide(Layer.succeed(HttpRequest, systemRequest))
                )
            )
        ).resolves.toBeUndefined()
    })

    it('quotes a field that carries a separator', () => {
        const csv = auditRowsToCsv([row()])

        expect(csv).toContain('"vitest, with a comma"')
        // The detail is JSON, so its quotes are doubled rather than ending the cell.
        expect(csv).toContain('"{""role"":""admin""}"')
    })

    it('forwards every auth-audit filter to list and export', async () => {
        const filters = {
            action: 'role-change',
            actorId: 'admin-1',
            targetId: 'user-1',
            group: 'changed',
            resource: 'roles',
            outcome: 'refused',
            from: '2026-11-01T00:00:00.000Z',
            to: '2026-11-30T23:59:59.000Z',
            correlationId: 'corr-1',
            requestId: 'req-1',
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        } as const

        await Effect.runPromise(
            run({ userId: 'a1', role: 'admin' }, (audit) =>
                audit.list({ ...filters, limit: 50 })
            )
        )
        expect(list).toHaveBeenCalledWith({ ...filters, limit: 50 })

        await Effect.runPromise(
            run({ userId: 'a1', role: 'admin' }, (audit) =>
                audit.export({ ...filters, limit: 1000 })
            )
        )
        expect(listAll).toHaveBeenCalledWith(
            { ...filters, limit: 1000 },
            AUDIT_EXPORT_ROW_LIMIT + 1
        )
    })

    it('records correlation headers and validates traceparent', async () => {
        const append = vi.fn((_event: unknown) => Effect.void)
        const service = new AuditService.live({
            list,
            listAll,
            append,
        } satisfies AuditRepositoryShape)
        const traceparent =
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

        await Effect.runPromise(
            Effect.gen(function* () {
                const audit = yield* AuditService
                yield* audit.record({ action: 'user-updated' })
            }).pipe(
                Effect.provideService(AuditService, service),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(HttpRequest, {
                    method: 'POST',
                    url: '/user',
                    headers: {
                        'x-correlation-id': ' corr-1 ',
                        'x-request-id': ' req-1 ',
                        traceparent: ` ${traceparent} `,
                    },
                })
            )
        )

        expect(append).toHaveBeenCalledWith(
            expect.objectContaining({
                correlationId: 'corr-1',
                requestId: 'req-1',
                traceparent,
            })
        )
    })

    it('falls back to x-request-id and refuses a malformed traceparent', async () => {
        const append = vi.fn((_event: unknown) => Effect.void)
        const service = new AuditService.live({
            list,
            listAll,
            append,
        } satisfies AuditRepositoryShape)

        await Effect.runPromise(
            Effect.gen(function* () {
                const audit = yield* AuditService
                yield* audit.record({ action: 'user-updated' })
            }).pipe(
                Effect.provideService(AuditService, service),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(HttpRequest, {
                    method: 'POST',
                    url: '/user',
                    headers: {
                        'x-request-id': 'req-only',
                        traceparent:
                            '00-4BF92F3577B34DA6A3CE929D0E0E4736-00F067AA0BA902B7-01',
                    },
                })
            )
        )

        expect(append).toHaveBeenCalledWith(
            expect.objectContaining({
                correlationId: 'req-only',
                requestId: 'req-only',
                traceparent: null,
            })
        )
    })

    it('bounds correlation headers without throwing', async () => {
        const append = vi.fn((_event: unknown) => Effect.void)
        const service = new AuditService.live({
            list,
            listAll,
            append,
        } satisfies AuditRepositoryShape)

        await Effect.runPromise(
            Effect.gen(function* () {
                const audit = yield* AuditService
                yield* audit.record({ action: 'user-updated' })
            }).pipe(
                Effect.provideService(AuditService, service),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(HttpRequest, {
                    method: 'POST',
                    url: '/user',
                    headers: {
                        'x-correlation-id': 'c'.repeat(250),
                        'x-request-id': '   ',
                        traceparent: 'not-a-traceparent',
                    },
                })
            )
        )

        expect(append).toHaveBeenCalledWith(
            expect.objectContaining({
                correlationId: 'c'.repeat(200),
                requestId: null,
                traceparent: null,
            })
        )
    })
})
