import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Cause, Effect, Exit } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { LocalDatabaseError } from '@deployer/node-state'
import { LOCAL_MIGRATIONS_DIR } from '@deployer/schema/migrations'

import { makeLocalDatabaseHost } from './local-database.module'

const dirs: string[] = []
const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'local-database-module-'))
    dirs.push(dir)
    return dir
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

describe('makeLocalDatabaseHost', () => {
    it('does not create a file, directory or migration when disabled', async () => {
        const dir = tempDir()
        const databasePath = join(dir, 'not-created', 'local.db')
        const host = makeLocalDatabaseHost({
            enabled: false,
            databasePath,
            migrationsDir: LOCAL_MIGRATIONS_DIR,
        })

        expect(host.enabled).toBe(false)
        expect(() => host.database.client).toThrow(/disabled/i)
        await expect(
            Effect.runPromise(host.onModuleInit())
        ).resolves.toBeUndefined()
        expect(existsSync(join(dir, 'not-created'))).toBe(false)
        expect(existsSync(databasePath)).toBe(false)

        const exit = await Effect.runPromiseExit(
            host.database.use('read node_config', () => null)
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.squash(exit.cause)).toBeInstanceOf(LocalDatabaseError)
        }
        await expect(
            Effect.runPromise(host.onModuleDestroy())
        ).resolves.toBeUndefined()
    })

    it('still opens and migrates when enabled', async () => {
        const dir = tempDir()
        const databasePath = join(dir, 'local.db')
        const host = makeLocalDatabaseHost({
            enabled: true,
            databasePath,
            migrationsDir: LOCAL_MIGRATIONS_DIR,
        })

        await Effect.runPromise(host.onModuleInit())
        expect(existsSync(databasePath)).toBe(true)
        await Effect.runPromise(host.onModuleDestroy())
    })
})
