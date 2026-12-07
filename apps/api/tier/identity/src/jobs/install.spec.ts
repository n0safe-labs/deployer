import { describe, expect, it } from 'vitest'

import {
    describeError,
    parseInstallEnv,
    redact,
    runInstall,
    type DatabaseState,
    type InstallInput,
    type InstallOps,
} from './install'
import { serializeEvent, type InstallEvent } from './install-protocol'

const PASSWORD = 'S3cret-pass!'
const URL_WITH_CREDENTIALS = 'postgresql://app:hunter2@db:5432/deployer'

const env = {
    INSTALL_DATABASE_URL: URL_WITH_CREDENTIALS,
    INSTALL_ADMIN_NAME: 'Ada',
    INSTALL_ADMIN_EMAIL: 'ada@example.com',
    INSTALL_ADMIN_PASSWORD: PASSWORD,
}

const input: InstallInput = {
    databaseUrl: URL_WITH_CREDENTIALS,
    adminName: 'Ada',
    adminEmail: 'ada@example.com',
    adminPassword: PASSWORD,
    migrationsDir: undefined,
}

function fakeOps(
    state: DatabaseState,
    overrides: Partial<InstallOps> = {}
): { ops: InstallOps; calls: string[] } {
    const calls: string[] = []
    const ops: InstallOps = {
        inspect: () => Promise.resolve(state),
        runMigrations: () => {
            calls.push('migrate')
            return Promise.resolve()
        },
        seedAdmin: () => {
            calls.push('seed')
            return Promise.resolve('created')
        },
        ...overrides,
    }
    return { ops, calls }
}

async function run(ops: InstallOps) {
    const events: InstallEvent[] = []
    const result = await runInstall(ops, input, (event) => events.push(event))
    return { result, events }
}

describe('parseInstallEnv', () => {
    it('accepts a complete environment', () => {
        const parsed = parseInstallEnv(env)
        expect(parsed.ok).toBe(true)
    })

    it('names the missing variables and never echoes a value', () => {
        const parsed = parseInstallEnv({
            INSTALL_DATABASE_URL: 'mysql://user:topsecret@db/x',
        })
        expect(parsed.ok).toBe(false)
        if (parsed.ok) return
        const text = parsed.problems.join('\n')
        expect(text).toContain('INSTALL_DATABASE_URL')
        expect(text).toContain('INSTALL_ADMIN_NAME')
        expect(text).toContain('INSTALL_ADMIN_EMAIL')
        expect(text).toContain('INSTALL_ADMIN_PASSWORD')
        expect(text).not.toContain('topsecret')
    })

    it('does not leak a malformed email', () => {
        const parsed = parseInstallEnv({
            ...env,
            INSTALL_ADMIN_EMAIL: 'not an email',
        })
        expect(parsed.ok).toBe(false)
        if (parsed.ok) return
        expect(parsed.problems.join('\n')).not.toContain('not an email')
    })
})

describe('redact', () => {
    it('masks URL credentials and listed secrets', () => {
        const text = `connect ${URL_WITH_CREDENTIALS} failed, password ${PASSWORD}`
        const out = redact(text, [PASSWORD])
        expect(out).not.toContain('hunter2')
        expect(out).not.toContain(PASSWORD)
        expect(out).toContain('://***@db:5432')
    })

    it('ignores empty secrets', () => {
        expect(redact('abc', [''])).toBe('abc')
    })
})

describe('serializeEvent', () => {
    it('is one line of valid JSON', () => {
        const line = serializeEvent({
            type: 'log',
            stepId: 'run_migrations',
            line: 'a\nb',
        })
        expect(line.endsWith('\n')).toBe(true)
        expect(line.slice(0, -1)).not.toContain('\n')
        expect(JSON.parse(line)).toEqual({
            type: 'log',
            stepId: 'run_migrations',
            line: 'a\nb',
        })
    })
})

describe('runInstall', () => {
    it('runs every step on an empty database', async () => {
        const { ops, calls } = fakeOps({
            tables: [],
            migrated: false,
            adminExists: false,
        })
        const { result, events } = await run(ops)
        expect(result.ok).toBe(true)
        expect(calls).toEqual(['migrate', 'seed'])
        expect(events.at(-1)).toEqual({ type: 'done' })
        expect(events).toContainEqual({
            type: 'step',
            id: 'seed_initial_data',
            status: 'completed',
            detail: 'Super-admin created',
        })
    })

    it('skips everything when already installed with its admin', async () => {
        const { ops, calls } = fakeOps({
            tables: ['user'],
            migrated: true,
            adminExists: true,
        })
        const { result, events } = await run(ops)
        expect(result.ok).toBe(true)
        expect(calls).toEqual([])
        const skipped = events.flatMap((event) =>
            event.type === 'step' && event.status === 'skipped'
                ? [event.id]
                : []
        )
        expect(skipped).toEqual([
            'ensure_empty',
            'run_migrations',
            'seed_initial_data',
        ])
        expect(events.at(-1)).toEqual({ type: 'done' })
    })

    it('resumes when migrated but the admin is missing', async () => {
        const { ops, calls } = fakeOps({
            tables: ['user'],
            migrated: true,
            adminExists: false,
        })
        const { result } = await run(ops)
        expect(result.ok).toBe(true)
        expect(calls).toEqual(['migrate', 'seed'])
    })

    it('fails ensure_empty on a foreign non-empty database', async () => {
        const { ops, calls } = fakeOps({
            tables: ['orders'],
            migrated: false,
            adminExists: false,
        })
        const { result, events } = await run(ops)
        expect(result).toMatchObject({ ok: false, stepId: 'ensure_empty' })
        expect(calls).toEqual([])
        expect(events.some((event) => event.type === 'done')).toBe(false)
    })

    it('reports a redacted failure for a failing step', async () => {
        const { ops } = fakeOps(
            { tables: [], migrated: false, adminExists: false },
            {
                seedAdmin: () =>
                    Promise.reject(
                        new Error(`bad ${PASSWORD} at ${URL_WITH_CREDENTIALS}`)
                    ),
            }
        )
        const { result, events } = await run(ops)
        expect(result).toMatchObject({ ok: false, stepId: 'seed_initial_data' })
        const serialized = events.map((event) => serializeEvent(event)).join('')
        expect(serialized).not.toContain(PASSWORD)
        expect(serialized).not.toContain('hunter2')
    })
})

describe('runInstall: the bootstrap lock', () => {
    const empty: DatabaseState = {
        tables: [],
        migrated: false,
        adminExists: false,
    }

    it('takes the lock before it looks at the database and releases it after the last step', async () => {
        const order: string[] = []
        const { ops } = fakeOps(empty, {
            lock: () => {
                order.push('lock')
                return Promise.resolve(() => {
                    order.push('unlock')
                    return Promise.resolve()
                })
            },
            inspect: () => {
                order.push('inspect')
                return Promise.resolve(empty)
            },
            runMigrations: () => {
                order.push('migrate')
                return Promise.resolve()
            },
            seedAdmin: () => {
                order.push('seed')
                return Promise.resolve('created')
            },
        })
        const { result } = await run(ops)
        expect(result).toEqual({ ok: true })
        expect(order).toEqual(['lock', 'inspect', 'migrate', 'seed', 'unlock'])
    })

    it('releases the lock when a step fails', async () => {
        let released = false
        const { ops } = fakeOps(empty, {
            lock: () =>
                Promise.resolve(() => {
                    released = true
                    return Promise.resolve()
                }),
            runMigrations: () => Promise.reject(new Error('boom')),
        })
        const { result } = await run(ops)
        expect(result).toMatchObject({ ok: false, stepId: 'run_migrations' })
        expect(released).toBe(true)
    })

    it('fails ensure_empty, not later, when the lock cannot be taken', async () => {
        const { ops, calls } = fakeOps(empty, {
            lock: () =>
                Promise.reject(
                    new Error('Another process held the bootstrap lock')
                ),
        })
        const { result, events } = await run(ops)
        expect(result).toMatchObject({ ok: false, stepId: 'ensure_empty' })
        expect(calls).toEqual([])
        expect(events.at(-1)).toMatchObject({
            type: 'step',
            id: 'ensure_empty',
            status: 'failed',
        })
    })

    it('finishes the install on a database another process already migrated', async () => {
        const migratedByApi: DatabaseState = {
            tables: ['account', 'user'],
            migrated: true,
            adminExists: false,
        }
        const { ops, calls } = fakeOps(migratedByApi, {
            lock: () => Promise.resolve(() => Promise.resolve()),
        })
        const { result, events } = await run(ops)
        expect(result).toEqual({ ok: true })
        expect(calls).toEqual(['migrate', 'seed'])
        expect(events).toContainEqual(
            expect.objectContaining({ id: 'ensure_empty', status: 'skipped' })
        )
    })
})

describe('describeError', () => {
    it('appends the database message that a driver hides inside the failed SQL', () => {
        const root = new Error('relation "account" already exists')
        const wrapped = new Error(
            'Failed query: CREATE TABLE "account" (...)',
            { cause: root }
        )
        expect(describeError(wrapped)).toBe(
            'Failed query: CREATE TABLE "account" (...) (cause: relation "account" already exists)'
        )
    })

    it('does not repeat a message and stops after a few levels', () => {
        const a = new Error('same')
        const b = new Error('same', { cause: a })
        expect(describeError(b)).toBe('same')
        let deep: Error = new Error('level 0')
        for (let i = 1; i < 10; i += 1)
            deep = new Error(`level ${String(i)}`, { cause: deep })
        expect(describeError(deep).split(' <- ').length).toBeLessThanOrEqual(3)
    })

    it('handles a non-error value', () => {
        expect(describeError('plain text')).toBe('plain text')
        expect(describeError(undefined)).toBe('Unknown error')
    })
})
