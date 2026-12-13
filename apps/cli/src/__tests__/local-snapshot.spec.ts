import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BackupGate } from '../local/backup-gate'
import { LocalSnapshotService } from '../local/local-snapshot.service'

import type { BackupRecord } from '../local/backup-gate'
import type {
    CommandRunOptions,
    CommandRunnerShape,
    ProcessOutput,
} from '../local/install-preflight'

const directories: string[] = []

afterEach(() => {
    for (const directory of directories.splice(0)) {
        rmSync(directory, { recursive: true, force: true })
    }
})

function temporaryDirectory(): string {
    const directory = mkdtempSync(join(tmpdir(), 'deployer-snapshot-'))
    directories.push(directory)
    return directory
}

type Call = {
    readonly command: string
    readonly args: readonly string[]
    readonly stdinFile?: string
}

function fakeRunner(respond: (call: Call) => ProcessOutput | undefined) {
    const calls: Call[] = []
    const runner: CommandRunnerShape = {
        run: (
            command: string,
            args: readonly string[],
            options?: CommandRunOptions
        ) => {
            const call: Call = {
                command,
                args: [...args],
                ...(options?.stdinFile === undefined
                    ? {}
                    : { stdinFile: options.stdinFile }),
            }
            calls.push(call)
            return Effect.succeed(
                respond(call) ?? { code: 0, stdout: '', stderr: '' }
            )
        },
    }
    return { runner, calls }
}

function seedMigrations(productRoot: string, count: number): void {
    const directory = join(
        productRoot,
        'packages',
        'nest',
        'schema',
        'migrations',
        'global'
    )
    mkdirSync(directory, { recursive: true })
    for (let index = 0; index < count; index += 1) {
        mkdirSync(
            join(
                directory,
                `2026010${String(index)}_000${String(index)}_seed_${String(index)}`
            )
        )
    }
}

function writeSnapshot(backupRoot: string, name: string): string {
    const directory = join(backupRoot, name)
    mkdirSync(directory, { recursive: true })
    writeFileSync(
        join(directory, 'manifest.env'),
        [
            'CREATED_AT=2026-01-01T00:00:00Z',
            'PG_DATABASE=deployer',
            'PG_USER=deployer',
            'PG_DUMP=postgres-deployer.dump',
            'PG_IMAGE=postgres:16-alpine',
            '',
        ].join('\n')
    )
    writeFileSync(join(directory, 'SHA256SUMS'), 'checksums\n')
    writeFileSync(join(directory, 'postgres-deployer.dump'), 'dump\n')
    return directory
}

type DrillOptions = {
    readonly applied?: number
    readonly restoreCode?: number
    readonly verifyCode?: number
    readonly users?: string
    readonly projects?: string
}

function drillResponder(
    options: DrillOptions = {}
): (call: Call) => ProcessOutput | undefined {
    return (call) => {
        if (call.command === 'bash') {
            if (call.args.includes('--verify-only')) {
                return options.verifyCode === undefined ||
                    options.verifyCode === 0
                    ? {
                          code: 0,
                          stdout: 'Verified — nothing was changed',
                          stderr: '',
                      }
                    : {
                          code: options.verifyCode,
                          stdout: '',
                          stderr: 'checksum mismatch — the snapshot is corrupted',
                      }
            }
            return { code: 0, stdout: 'Restore complete', stderr: '' }
        }
        if (call.command !== 'docker') return undefined
        if (call.args[0] === 'run') {
            return { code: 0, stdout: 'container-id\n', stderr: '' }
        }
        if (call.args[0] === 'rm') {
            return { code: 0, stdout: 'container-id\n', stderr: '' }
        }
        if (call.args.includes('pg_isready')) {
            return { code: 0, stdout: 'accepting connections\n', stderr: '' }
        }
        if (call.args.includes('pg_restore')) {
            return options.restoreCode === undefined ||
                options.restoreCode === 0
                ? { code: 0, stdout: '', stderr: '' }
                : {
                      code: options.restoreCode,
                      stdout: '',
                      stderr: 'pg_restore: error: could not execute query',
                  }
        }
        if (call.args.includes('psql')) {
            const sql = call.args.at(-1) ?? ''
            if (sql.includes('__drizzle_migrations')) {
                if (sql.includes('max(')) {
                    return { code: 0, stdout: '1735689600000\n', stderr: '' }
                }
                return {
                    code: 0,
                    stdout: `${String(options.applied ?? 3)}\n`,
                    stderr: '',
                }
            }
            if (sql.includes('FROM "user"')) {
                return {
                    code: 0,
                    stdout: `${options.users ?? '2'}\n`,
                    stderr: '',
                }
            }
            if (sql.includes('FROM projects')) {
                return {
                    code: 0,
                    stdout: `${options.projects ?? '5'}\n`,
                    stderr: '',
                }
            }
        }
        return undefined
    }
}

function makeService(
    options: {
        readonly respond?: (call: Call) => ProcessOutput | undefined
        readonly migrations?: number
        readonly createRestoreScript?: boolean
    } = {}
) {
    const productRoot = temporaryDirectory()
    const backupRoot = join(productRoot, 'backups')
    mkdirSync(backupRoot, { recursive: true })
    if (options.createRestoreScript !== false) {
        mkdirSync(join(productRoot, 'scripts'), { recursive: true })
        writeFileSync(
            join(productRoot, 'scripts', 'restore.sh'),
            '#!/bin/bash\n'
        )
    }
    if (options.migrations !== undefined) {
        seedMigrations(productRoot, options.migrations)
    }
    const fake = fakeRunner(options.respond ?? drillResponder())
    const service = new LocalSnapshotService.live({
        env: { ...process.env, DEPLOYER_BACKUP_DIR: backupRoot },
        productRoot,
        runner: fake.runner,
        readyAttempts: 2,
        retryDelayMs: 1,
    })
    return {
        productRoot,
        backupRoot,
        calls: fake.calls,
        service,
    }
}

describe('local snapshot drill', () => {
    it('passes a snapshot whose dump restores and whose canaries answer', async () => {
        const local = makeService({ migrations: 3 })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')
        const result = await Effect.runPromise(local.service.drill())

        expect(result.data.status).toBe('passed')
        expect(result.exitCode).toBeUndefined()
        expect(result.data.schema).toEqual({
            applied: 3,
            latestMigrationAt: '2025-01-01T00:00:00.000Z',
            supported: 3,
        })
        expect(result.data.checks.map((check) => check.id)).toEqual([
            'verify',
            'temp-database',
            'restore',
            'schema-migrations',
            'table-user',
            'table-projects',
            'schema-supported',
        ])
        expect(
            result.data.checks.every((check) => check.outcome !== 'failed')
        ).toBe(true)
        expect(
            local.calls.some(
                (call) => call.command === 'docker' && call.args[0] === 'rm'
            )
        ).toBe(true)
        const restore = local.calls.find(
            (call) =>
                call.command === 'docker' && call.args.includes('pg_restore')
        )
        expect(restore?.stdinFile).toContain('postgres-deployer.dump')
    })

    it('fails (never passes) when pg_restore fails, and still removes the container', async () => {
        const local = makeService({
            migrations: 3,
            respond: drillResponder({ restoreCode: 1 }),
        })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')
        const result = await Effect.runPromise(local.service.drill())

        expect(result.exitCode).toBe(4)
        expect(result.data.status).toBe('failed')
        expect(
            result.data.checks.find((check) => check.id === 'restore')?.outcome
        ).toBe('failed')
        expect(result.data.schema.applied).toBeNull()
        expect(
            local.calls.some(
                (call) =>
                    call.command === 'docker' && call.args.includes('psql')
            )
        ).toBe(false)
        expect(
            local.calls.some(
                (call) => call.command === 'docker' && call.args[0] === 'rm'
            )
        ).toBe(true)
    })

    it('refuses a snapshot whose checksums do not verify', async () => {
        const local = makeService({
            migrations: 3,
            respond: drillResponder({ verifyCode: 1 }),
        })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')

        await expect(
            Effect.runPromise(local.service.drill())
        ).rejects.toMatchObject({
            code: 'SNAPSHOT_VERIFY_FAILED',
            exitCode: 4,
        })
        expect(local.calls.some((call) => call.command === 'docker')).toBe(
            false
        )
    })

    it('uses the newest timestamp-named snapshot for `latest`', async () => {
        const local = makeService({ migrations: 3 })
        writeSnapshot(local.backupRoot, '20251201T000000Z-old')
        const newest = writeSnapshot(local.backupRoot, '20260102T000000Z-new')
        const result = await Effect.runPromise(local.service.drill())
        expect(result.data.snapshot).toBe(newest)
        const verify = local.calls.find(
            (call) =>
                call.command === 'bash' && call.args.includes('--verify-only')
        )
        expect(verify?.args[1]).toBe(newest)
    })

    it('reports the supported count as skipped when the checkout is absent', async () => {
        const local = makeService()
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')
        const result = await Effect.runPromise(local.service.drill())

        expect(result.data.status).toBe('passed')
        expect(result.data.schema.supported).toBeNull()
        expect(
            result.data.checks.find((check) => check.id === 'schema-supported')
                ?.outcome
        ).toBe('skipped')
    })
})

describe('local snapshot restore', () => {
    it('requires --yes before touching anything', async () => {
        const local = makeService({ migrations: 3 })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')
        await expect(
            Effect.runPromise(local.service.restore({ yes: false }))
        ).rejects.toMatchObject({
            code: 'RESTORE_NOT_CONFIRMED',
            exitCode: 2,
        })
        expect(local.calls).toEqual([])
    })

    it('refuses a snapshot from a newer schema before the destructive step', async () => {
        const local = makeService({
            migrations: 3,
            respond: drillResponder({ applied: 4 }),
        })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')

        await expect(
            Effect.runPromise(local.service.restore({ yes: true }))
        ).rejects.toMatchObject({
            code: 'RESTORE_SCHEMA_TOO_NEW',
            exitCode: 1,
            details: { applied: 4, supported: 3 },
        })
        expect(
            local.calls.some(
                (call) => call.command === 'bash' && call.args.includes('--yes')
            )
        ).toBe(false)
    })

    it('drills first, then restores --yes [--stop] on exit 0', async () => {
        const local = makeService({ migrations: 3 })
        const snapshot = writeSnapshot(
            local.backupRoot,
            '20260101T000000Z-test'
        )
        const result = await Effect.runPromise(
            local.service.restore({ yes: true, stop: true })
        )

        expect(result.data).toMatchObject({
            snapshot,
            verified: true,
            restored: true,
        })
        expect(result.data.schema.applied).toBe(3)
        const destructive = local.calls.find(
            (call) => call.command === 'bash' && call.args.includes('--yes')
        )
        expect(destructive?.args).toEqual([
            join(local.productRoot, 'scripts', 'restore.sh'),
            snapshot,
            '--yes',
            '--stop',
        ])
    })

    it('--skip-drill restores without claiming verification', async () => {
        const local = makeService({ migrations: 3 })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')
        const result = await Effect.runPromise(
            local.service.restore({ yes: true, skipDrill: true })
        )

        expect(result.data.verified).toBe(false)
        expect(result.data.restored).toBe(true)
        expect(
            local.calls.some(
                (call) =>
                    call.command === 'bash' &&
                    call.args.includes('--verify-only')
            )
        ).toBe(false)
    })

    it('refuses when the drill itself fails', async () => {
        const local = makeService({
            migrations: 3,
            respond: drillResponder({ restoreCode: 1 }),
        })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')

        await expect(
            Effect.runPromise(local.service.restore({ yes: true }))
        ).rejects.toMatchObject({
            code: 'RESTORE_DRILL_FAILED',
            exitCode: 4,
        })
        expect(
            local.calls.some(
                (call) => call.command === 'bash' && call.args.includes('--yes')
            )
        ).toBe(false)
    })

    it('fails honestly when scripts/restore.sh exits nonzero', async () => {
        const local = makeService({
            migrations: 3,
            respond: (call) =>
                call.command === 'bash' && call.args.includes('--yes')
                    ? { code: 1, stdout: '', stderr: 'restore failed' }
                    : drillResponder()(call),
        })
        writeSnapshot(local.backupRoot, '20260101T000000Z-test')

        await expect(
            Effect.runPromise(local.service.restore({ yes: true }))
        ).rejects.toMatchObject({
            code: 'RESTORE_FAILED',
            exitCode: 4,
        })
    })
})

describe('local backup', () => {
    it('delegates to BackupGate and forwards the label', async () => {
        const local = makeService()
        const record: BackupRecord = {
            id: '20260101T000000Z-pre-upgrade',
            path: join(local.backupRoot, '20260101T000000Z-pre-upgrade'),
            project: 'nextjs-nestjs',
            createdAt: '2026-01-01T00:00:00.000Z',
        }
        const gate = {
            available: () => true,
            run: vi.fn(() => Effect.succeed(record)),
        }
        const result = await Effect.runPromise(
            local.service
                .backup({ label: 'pre-upgrade' })
                .pipe(
                    Effect.provideService(
                        BackupGate,
                        gate as unknown as BackupGate['Service']
                    )
                )
        )
        expect(gate.run).toHaveBeenCalledWith({ label: 'pre-upgrade' })
        expect(result.data).toEqual(record)
        expect(result.human).toContain(record.path)
    })
})
