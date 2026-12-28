import { PgDialect } from 'drizzle-orm/pg-core'
import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    account,
    apikey,
    session,
    user as userTable,
} from '@deployer/schema/global/identity/auth'
import { authzEpoch } from '@deployer/schema/global/identity/authz-epoch'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { UserRepositoryFailure } from '../user.failures'
import { UserRepository } from './user.repository'

const dialect = new PgDialect()

type Handle = 'root' | 'tx'

type Conflict = {
    readonly target?: unknown
    readonly set?: { readonly value?: unknown; readonly updatedAt?: unknown }
}

type WriteRecord = {
    readonly handle: Handle
    readonly kind: 'insert' | 'update' | 'delete'
    readonly table: unknown
    readonly values?: unknown
    readonly set?: unknown
    conflict?: Conflict
}

type FakeOptions = {
    readonly accountRow?: { readonly id: string } | null
    readonly ownerRows?: readonly { readonly id: string }[]
    readonly sessionDeleteRows?: readonly { readonly id: string }[]
    readonly apikeyDeleteRows?: readonly { readonly id: string }[]
    readonly bumpReject?: Error
}

function tableName(table: unknown): string {
    if (table === account) return 'account'
    if (table === apikey) return 'apikey'
    if (table === session) return 'session'
    if (table === userTable) return 'user'
    if (table === authzEpoch) return 'authzEpoch'
    return 'other'
}

function userRow(values: Record<string, unknown>) {
    return {
        id: 'user-1',
        name: 'Ada',
        email: 'ada@example.com',
        emailVerified: true,
        image: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        role: 'viewer',
        banned: false,
        ...values,
    }
}

type SelectBuilder = Effect.Effect<unknown[]> & {
    where: (condition: unknown) => SelectBuilder
    limit: (limit: number) => Effect.Effect<unknown[]>
    for: (strength: string, config?: unknown) => Effect.Effect<unknown[]>
    orderBy: (...columns: unknown[]) => Effect.Effect<unknown[]>
}

type WriteQuery = Effect.Effect<undefined> & {
    returning: (selection?: unknown) => Effect.Effect<unknown[]>
}

function makeWriter(
    handle: Handle,
    events: string[],
    writes: WriteRecord[],
    options: FakeOptions
) {
    const select = vi.fn(() => ({
        from: vi.fn((table: unknown) => {
            const rows = (): unknown[] => {
                if (table === account) {
                    return options.accountRow === null
                        ? []
                        : [options.accountRow ?? { id: 'account-1' }]
                }
                if (table === userTable) return [...(options.ownerRows ?? [])]
                return []
            }
            const builder: SelectBuilder = Object.assign(
                Effect.suspend(() => Effect.succeed(rows())),
                {
                    where: vi.fn(() => builder),
                    limit: vi.fn(() => Effect.succeed(rows())),
                    for: vi.fn(() => Effect.succeed(rows())),
                    orderBy: vi.fn(() => Effect.succeed(rows())),
                }
            )
            return builder
        }),
    }))

    const update = vi.fn((table: unknown) => ({
        set: vi.fn((values: unknown) => ({
            where: vi.fn((condition: unknown) => {
                writes.push({ handle, kind: 'update', table, values })
                events.push(`${handle}:update:${tableName(table)}`)
                const rows =
                    table === userTable
                        ? [userRow(values as Record<string, unknown>)]
                        : []
                const result: WriteQuery = Object.assign(
                    Effect.succeed(undefined),
                    {
                        returning: vi.fn(() => Effect.succeed(rows)),
                        condition,
                    }
                )
                return result
            }),
        })),
    }))

    const deleteFn = vi.fn((table: unknown) => ({
        where: vi.fn((condition: unknown) => {
            writes.push({ handle, kind: 'delete', table })
            events.push(`${handle}:delete:${tableName(table)}`)
            const rows: unknown[] =
                table === session
                    ? [...(options.sessionDeleteRows ?? [{ id: 'session-1' }])]
                    : table === apikey
                      ? [...(options.apikeyDeleteRows ?? [{ id: 'key-1' }])]
                      : []
            const result: WriteQuery = Object.assign(
                Effect.succeed(undefined),
                {
                    returning: vi.fn(() => Effect.succeed(rows)),
                    condition,
                }
            )
            return result
        }),
    }))

    const insert = vi.fn((table: unknown) => ({
        values: vi.fn((values: unknown) => {
            const record: WriteRecord = { handle, kind: 'insert', table, values }
            writes.push(record)
            events.push(`${handle}:insert:${tableName(table)}`)
            const result = Object.assign(Effect.succeed(undefined), {
                onConflictDoUpdate: vi.fn((conflict: Conflict) => {
                    record.conflict = conflict
                    events.push(`${handle}:epoch-bump`)
                    if (
                        table === authzEpoch &&
                        options.bumpReject !== undefined
                    ) {
                        return Effect.fail(options.bumpReject)
                    }
                    return Effect.succeed(undefined)
                }),
                returning: vi.fn(() => Effect.succeed([])),
            })
            return result
        }),
    }))

    return { select, update, delete: deleteFn, insert }
}

function makeFakeDb(options: FakeOptions = {}) {
    const events: string[] = []
    const writes: WriteRecord[] = []
    const tx = makeWriter('tx', events, writes, options)
    const root = makeWriter('root', events, writes, options)
    const transaction = vi.fn(
        <A, E>(run: (transaction: unknown) => Effect.Effect<A, E>) =>
            Effect.suspend(() => {
                events.push('tx:begin')
                return run(tx).pipe(
                    Effect.onExit((exit) =>
                        Effect.sync(() => {
                            events.push(
                                Exit.isSuccess(exit)
                                    ? 'tx:commit'
                                    : 'tx:rollback'
                            )
                        })
                    )
                )
            })
    )
    return {
        db: { ...root, transaction },
        events,
        writes,
        transaction,
        tx,
    }
}

function runRepository<A>(
    db: unknown,
    effect: Effect.Effect<A, UserRepositoryFailure, DatabasePort>
) {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(DatabasePort, { db } as never)
        )
    )
}

function epochWrites(writes: readonly WriteRecord[]): WriteRecord[] {
    return writes.filter(
        (write) => write.kind === 'insert' && write.table === authzEpoch
    )
}

function expectEpochBumpInTransaction(fake: ReturnType<typeof makeFakeDb>) {
    expect(fake.transaction).toHaveBeenCalledTimes(1)
    expect(fake.writes.filter((write) => write.handle === 'root')).toEqual([])
    const epochs = epochWrites(fake.writes)
    expect(epochs).toHaveLength(1)
    const [epoch] = epochs
    expect(epoch?.handle).toBe('tx')
    expect(epoch?.values).toEqual({ id: 'global', value: 1 })
    expect(epoch?.conflict?.target).toBe(authzEpoch.id)
    expect(epoch?.conflict?.set?.updatedAt).toBeInstanceOf(Date)
    const sql = dialect.sqlToQuery(epoch?.conflict?.set?.value as never)
    expect(sql.sql).toContain('authz_epoch')
    expect(sql.sql).toContain('+ 1')
    expect(fake.events[0]).toBe('tx:begin')
    expect(fake.events[fake.events.length - 1]).toBe('tx:commit')
}

function writeNames(fake: ReturnType<typeof makeFakeDb>): string[] {
    return fake.writes.map(
        (write) => `${write.kind}:${tableName(write.table)}`
    )
}

describe('UserRepository revocation epoch bumps', () => {
    it('writes the password, deletes credentials and bumps the epoch in one transaction', async () => {
        const fake = makeFakeDb()

        await runRepository(
            fake.db,
            new UserRepository.live().setPasswordAndRevokeCredentials(
                'user-1',
                'new-password-hash'
            )
        )

        expect(writeNames(fake)).toEqual([
            'update:account',
            'delete:session',
            'delete:apikey',
            'insert:authzEpoch',
        ])
        const accountUpdate = fake.writes.find(
            (write) => write.kind === 'update' && write.table === account
        )
        expect(accountUpdate?.values).toMatchObject({
            password: 'new-password-hash',
        })
        expectEpochBumpInTransaction(fake)
    })

    it('creates the credential account in the same transaction when none exists', async () => {
        const fake = makeFakeDb({ accountRow: null })

        await runRepository(
            fake.db,
            new UserRepository.live().setPasswordAndRevokeCredentials(
                'user-1',
                'new-password-hash'
            )
        )

        expect(writeNames(fake)).toEqual([
            'insert:account',
            'delete:session',
            'delete:apikey',
            'insert:authzEpoch',
        ])
        expectEpochBumpInTransaction(fake)
    })

    it('revokes one session and bumps the epoch in the same transaction', async () => {
        const fake = makeFakeDb({
            sessionDeleteRows: [{ id: 'session-9' }],
        })

        const revoked = await runRepository(
            fake.db,
            new UserRepository.live().revokeSession('user-1', 'session-9')
        )

        expect(revoked).toBe(true)
        expect(writeNames(fake)).toEqual([
            'delete:session',
            'insert:authzEpoch',
        ])
        expectEpochBumpInTransaction(fake)
    })

    it('does not bump the epoch when the session to revoke does not exist', async () => {
        const fake = makeFakeDb({ sessionDeleteRows: [] })

        const revoked = await runRepository(
            fake.db,
            new UserRepository.live().revokeSession('user-1', 'missing')
        )

        expect(revoked).toBe(false)
        expect(writeNames(fake)).toEqual(['delete:session'])
        expect(epochWrites(fake.writes)).toEqual([])
    })

    it('revokes every session/key and bumps the epoch in one transaction', async () => {
        const fake = makeFakeDb()

        await runRepository(
            fake.db,
            new UserRepository.live().revokeCredentials('user-1')
        )

        expect(writeNames(fake)).toEqual([
            'delete:session',
            'delete:apikey',
            'insert:authzEpoch',
        ])
        expectEpochBumpInTransaction(fake)
    })

    it('bumps the epoch in the same transaction as a role change', async () => {
        const fake = makeFakeDb()

        const updated = await runRepository(
            fake.db,
            new UserRepository.live().applySecurityChange('user-1', {
                role: 'admin',
            })
        )

        expect(updated.role).toBe('admin')
        expect(writeNames(fake)).toEqual([
            'update:user',
            'insert:authzEpoch',
            'delete:session',
            'delete:apikey',
        ])
        expectEpochBumpInTransaction(fake)
    })

    it('bumps the epoch in the same transaction as a ban', async () => {
        const fake = makeFakeDb()

        const updated = await runRepository(
            fake.db,
            new UserRepository.live().applySecurityChange('user-1', {
                banned: true,
            })
        )

        expect(updated.banned).toBe(true)
        expect(writeNames(fake)).toEqual([
            'update:user',
            'insert:authzEpoch',
            'delete:session',
            'delete:apikey',
        ])
        expectEpochBumpInTransaction(fake)
    })

    it('bumps the epoch once when a patch changes role and bans together', async () => {
        const fake = makeFakeDb()

        await runRepository(
            fake.db,
            new UserRepository.live().applySecurityChange('user-1', {
                role: 'admin',
                banned: true,
            })
        )

        expect(epochWrites(fake.writes)).toHaveLength(1)
        expectEpochBumpInTransaction(fake)
    })

    it('does not bump or delete credentials on unban', async () => {
        const fake = makeFakeDb()

        const updated = await runRepository(
            fake.db,
            new UserRepository.live().applySecurityChange('user-1', {
                banned: false,
            })
        )

        expect(updated.banned).toBe(false)
        expect(writeNames(fake)).toEqual(['update:user'])
        expect(epochWrites(fake.writes)).toEqual([])
    })

    it('does not bump or delete credentials on a profile-only edit', async () => {
        const fake = makeFakeDb()

        await runRepository(
            fake.db,
            new UserRepository.live().applySecurityChange('user-1', {
                name: 'Grace',
            })
        )

        expect(writeNames(fake)).toEqual(['update:user'])
        expect(epochWrites(fake.writes)).toEqual([])
    })

    it('rolls back the transaction when the epoch bump fails', async () => {
        const fake = makeFakeDb({
            bumpReject: new Error('epoch store down'),
        })

        const exit = await Effect.runPromiseExit(
            new UserRepository.live()
                .applySecurityChange('user-1', { banned: true })
                .pipe(
                    Effect.provideService(DatabasePort, {
                        db: fake.db,
                    } as never)
                )
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.squash(exit.cause)).toBeInstanceOf(
                UserRepositoryFailure
            )
        }
        expect(fake.events[fake.events.length - 1]).toBe('tx:rollback')
    })
})
