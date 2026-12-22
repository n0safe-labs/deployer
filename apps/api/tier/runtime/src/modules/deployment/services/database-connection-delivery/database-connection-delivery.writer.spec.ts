import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
    DatabaseConnectionDeliveryError,
    DatabaseConnectionDeliveryWriter,
} from './database-connection-delivery.writer'

const DB_ID = '66666666-6666-4666-8666-666666666666'
const PASSWORD = 'super-secret-password'
const dirs: string[] = []

async function tempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'h03-db-delivery-'))
    dirs.push(dir)
    return dir
}

afterEach(async () => {
    for (const dir of dirs.splice(0)) {
        await rm(dir, { recursive: true, force: true })
    }
})

describe('DatabaseConnectionDeliveryWriter', () => {
    it('writes 0400 env/dsn files atomically and never returns plaintext', async () => {
        const dir = await tempDir()
        const writer = new DatabaseConnectionDeliveryWriter({
            now: () => new Date('2026-01-05T00:00:00.000Z'),
        })
        const result = await writer.write({
            sourceDir: dir,
            databaseId: DB_ID,
            engine: 'postgres',
            host: 'db.internal',
            port: 5432,
            databaseName: 'shop',
            username: 'app',
            password: PASSWORD,
        })
        expect(result.mount).toEqual({
            source: dir,
            target: '/run/deployer-secrets/database',
            readOnly: true,
        })
        expect(result.files.map((file) => [file.id, file.mode])).toEqual([
            ['env', '0400'],
            ['dsn', '0400'],
        ])
        expect(JSON.stringify(result)).not.toContain(PASSWORD)
        expect(Object.values(result.env).join(' ')).not.toContain(PASSWORD)
        expect(JSON.stringify(result.env)).not.toContain('DATABASE_URL')
        expect(result.previousPreserved).toBe(false)

        const envPath = join(dir, `${DB_ID}.env`)
        const dsnPath = join(dir, `${DB_ID}.dsn`)
        const envContent = await readFile(envPath, 'utf8')
        const dsnContent = await readFile(dsnPath, 'utf8')
        expect(envContent).toContain("DATABASE_URL='postgresql://app:")
        expect(envContent).toContain("@db.internal:5432/shop'")
        expect(envContent).toContain("DEPLOYER_DB_HOST='db.internal'")
        expect(dsnContent).toBe(
            `postgresql://app:${encodeURIComponent(PASSWORD)}@db.internal:5432/shop\n`
        )
        expect((await stat(envPath)).mode & 0o777).toBe(0o400)
        expect((await stat(dsnPath)).mode & 0o777).toBe(0o400)
        expect((await stat(dir)).mode & 0o777).toBe(0o700)
    })

    it('preserves the previous pair on rotation and removes both on revoke', async () => {
        const dir = await tempDir()
        const writer = new DatabaseConnectionDeliveryWriter()
        await writer.write({
            sourceDir: dir,
            databaseId: DB_ID,
            engine: 'postgres',
            host: 'db.internal',
            port: 5432,
            databaseName: 'shop',
            username: 'app',
            password: 'first-password',
        })
        const rotated = await writer.write({
            sourceDir: dir,
            databaseId: DB_ID,
            engine: 'postgres',
            host: 'db.internal',
            port: 5432,
            databaseName: 'shop',
            username: 'app',
            password: 'second-password',
        })
        expect(rotated.previousPreserved).toBe(true)
        const previousEnv = await readFile(
            join(dir, `${DB_ID}.env.previous`),
            'utf8'
        )
        const previousDsn = await readFile(
            join(dir, `${DB_ID}.dsn.previous`),
            'utf8'
        )
        expect(previousEnv).toContain('first-password')
        expect(previousDsn).toContain('first-password')
        const currentEnv = await readFile(join(dir, `${DB_ID}.env`), 'utf8')
        expect(currentEnv).toContain('second-password')
        expect(
            (await stat(join(dir, `${DB_ID}.env.previous`))).mode & 0o777
        ).toBe(0o400)

        const removed = await writer.remove({
            sourceDir: dir,
            databaseId: DB_ID,
        })
        expect(removed.removed).toBe(true)
        expect(removed.env.DEPLOYER_DB_ENV_FILE).toBe(
            `/run/deployer-secrets/database/${DB_ID}.env`
        )
        expect(removed.removedFiles).toHaveLength(4)
        await expect(stat(join(dir, `${DB_ID}.env`))).rejects.toMatchObject({
            code: 'ENOENT',
        })
        await expect(
            stat(join(dir, `${DB_ID}.env.previous`))
        ).rejects.toMatchObject({ code: 'ENOENT' })
        await expect(stat(join(dir, `${DB_ID}.dsn`))).rejects.toMatchObject({
            code: 'ENOENT',
        })
    })

    it('refuses a missing mount directory with a typed dependency error', async () => {
        const writer = new DatabaseConnectionDeliveryWriter()
        await expect(
            writer.write({
                sourceDir: '/definitely/missing/h03-secrets',
                databaseId: DB_ID,
                engine: 'postgres',
                host: 'db.internal',
                port: 5432,
                databaseName: 'shop',
                username: 'app',
                password: PASSWORD,
            })
        ).rejects.toSatisfy(
            (error: unknown) =>
                error instanceof DatabaseConnectionDeliveryError &&
                error.dependency === 'database-credential-mount' &&
                error.manualPath ===
                    'Mount a writable secrets directory into the workload' &&
                error.statusCode === 412
        )
        await expect(
            writer.remove({
                sourceDir: '/definitely/missing/h03-secrets',
                databaseId: DB_ID,
            })
        ).rejects.toBeInstanceOf(DatabaseConnectionDeliveryError)
    })

    it('refuses traversal database ids and rejects a file as mount directory', async () => {
        const dir = await tempDir()
        const file = join(dir, 'not-a-dir')
        await writeFile(file, 'x')
        const writer = new DatabaseConnectionDeliveryWriter()
        await expect(
            writer.write({
                sourceDir: dir,
                databaseId: '../../etc/passwd',
                engine: 'postgres',
                host: 'db.internal',
                port: 5432,
                databaseName: 'shop',
                username: 'app',
                password: PASSWORD,
            })
        ).rejects.toBeInstanceOf(DatabaseConnectionDeliveryError)
        await expect(
            writer.write({
                sourceDir: file,
                databaseId: DB_ID,
                engine: 'postgres',
                host: 'db.internal',
                port: 5432,
                databaseName: 'shop',
                username: 'app',
                password: PASSWORD,
            })
        ).rejects.toSatisfy(
            (error: unknown) =>
                error instanceof DatabaseConnectionDeliveryError &&
                error.dependency === 'database-credential-mount'
        )
    })
})
