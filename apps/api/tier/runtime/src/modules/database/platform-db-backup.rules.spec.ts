import { describe, expect, it } from 'vitest'

import {
    buildPlatformDbDumpContainer,
    buildPlatformDbListMetadataContainer,
    buildPlatformDbRestoreContainer,
    parsePlatformDbBackupMetadata,
    parsePlatformDbBackupMetadataLines,
    parsePostgresUrl,
    parseSha256,
    parseSizeBytes,
    planPlatformDbBackupRetention,
    platformDbConnectionEnvironment,
    resolvePlatformDbConnection,
    safePlatformDbBackupError,
    type PlatformDbBackupMetadata,
    type PlatformDbConnection,
} from './platform-db-backup.rules'

const BACKUP_ID = '33333333-3333-4333-8333-333333333333'
const PASSWORD = 's3cr3t-p@ss word'

const connection: PlatformDbConnection = {
    host: 'global-db',
    port: 5432,
    user: 'deployer',
    database: 'deployer',
    password: PASSWORD,
    hasPassword: true,
    network: 'deployer-platform',
}

const metadata = (
    overrides: Partial<PlatformDbBackupMetadata> = {}
): PlatformDbBackupMetadata => ({
    id: BACKUP_ID,
    createdAt: '2026-01-01T00:00:00.000Z',
    sizeBytes: 2048,
    database: 'deployer',
    format: 'custom',
    status: 'completed',
    error: null,
    sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    encryption: {
        status: 'unencrypted',
        algorithm: null,
        version: null,
        keyVersion: null,
        kdfVersion: null,
        nonceBase64: null,
        tagBase64: null,
        plaintextSizeBytes: null,
        plaintextSha256: null,
    },
    lastDrill: null,
    drills: [],
    source: 'local',
    remote: {
        status: 'not-configured',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    },
    ...overrides,
})

describe('platform database connection', () => {
    it('uses the managed env and never puts the password in argv', () => {
        const resolved = resolvePlatformDbConnection({
            managedEnabled: true,
            managedUrl: undefined,
            managedHost: 'global-db',
            managedPort: 5432,
            managedUser: 'deployer',
            managedPassword: PASSWORD,
            managedDatabase: 'deployer',
            nodeDatabaseUrl: null,
            network: 'deployer-platform',
        })

        const options = buildPlatformDbDumpContainer({
            backupId: BACKUP_ID,
            connection: resolved,
        })

        expect(options.Cmd).toEqual([
            'pg_dump',
            '--format=custom',
            '--compress=9',
            '--no-owner',
            '--no-privileges',
            '--host',
            'global-db',
            '--port',
            '5432',
            '--username',
            'deployer',
            '--dbname',
            'deployer',
            '--file',
            `/backups/${BACKUP_ID}.dump`,
        ])
        expect(JSON.stringify(options.Cmd)).not.toContain(PASSWORD)
        expect(options.name).not.toContain(PASSWORD)
        expect(JSON.stringify(options.Labels)).not.toContain(PASSWORD)
        expect(options.Env).toContain(`PGPASSWORD=${PASSWORD}`)
        expect(options.HostConfig?.NetworkMode).toBe('deployer-platform')
        expect(options.HostConfig?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: 'deployer-db-backups',
                Target: '/backups',
                ReadOnly: false,
            },
        ])
    })

    it('parses an explicit managed URL, including encoded credentials', () => {
        const resolved = resolvePlatformDbConnection({
            managedEnabled: true,
            managedUrl:
                'postgresql://app:p%40ss%20word@db.internal:6543/app_db',
            managedHost: 'ignored',
            managedPort: 5432,
            managedUser: 'ignored',
            managedPassword: 'ignored',
            managedDatabase: 'ignored',
            nodeDatabaseUrl: null,
            network: 'deployer-platform',
        })

        expect(resolved).toMatchObject({
            host: 'db.internal',
            port: 6543,
            user: 'app',
            database: 'app_db',
            password: 'p@ss word',
            hasPassword: true,
        })
        expect(parsePostgresUrl('postgres://u@h/db')).toMatchObject({
            host: 'h',
            port: 5432,
            user: 'u',
            database: 'db',
            hasPassword: false,
        })
    })

    it('falls back to the node database URL when the deployment does not own one', () => {
        const resolved = resolvePlatformDbConnection({
            managedEnabled: false,
            managedUrl: undefined,
            managedHost: 'ignored',
            managedPort: 5432,
            managedUser: 'ignored',
            managedPassword: undefined,
            managedDatabase: 'ignored',
            nodeDatabaseUrl: 'postgresql://svc:secret@10.0.0.5:5432/platform',
            network: 'deployer-platform-overlay',
        })

        expect(resolved.host).toBe('10.0.0.5')
        expect(resolved.database).toBe('platform')
        expect(resolved.network).toBe('deployer-platform-overlay')
    })

    it('refuses when no connection is configured instead of guessing', () => {
        expect(() =>
            resolvePlatformDbConnection({
                managedEnabled: false,
                managedUrl: undefined,
                managedHost: 'global-db',
                managedPort: 5432,
                managedUser: 'deployer',
                managedPassword: undefined,
                managedDatabase: 'deployer',
                nodeDatabaseUrl: null,
                network: 'deployer-platform',
            })
        ).toThrow(/not configured/)
    })

    it('refuses a managed database with no password', () => {
        expect(() =>
            resolvePlatformDbConnection({
                managedEnabled: true,
                managedUrl: undefined,
                managedHost: 'global-db',
                managedPort: 5432,
                managedUser: 'deployer',
                managedPassword: '',
                managedDatabase: 'deployer',
                nodeDatabaseUrl: null,
                network: 'deployer-platform',
            })
        ).toThrow(/no password configured/)
    })

    it('builds the connection environment without a password when there is none', () => {
        const env = platformDbConnectionEnvironment({
            ...connection,
            password: '',
            hasPassword: false,
        })
        expect(env).not.toContain('PGPASSWORD=')
        expect(env).toContain('PGCONNECT_TIMEOUT=15')
    })
})

describe('pg_restore composition', () => {
    it('uses --clean --if-exists --single-transaction and mounts the backup read-only', () => {
        const options = buildPlatformDbRestoreContainer({
            backupId: BACKUP_ID,
            connection,
        })
        expect(options.Cmd?.slice(0, 5)).toEqual([
            'pg_restore',
            '--clean',
            '--if-exists',
            '--single-transaction',
            '--no-owner',
        ])
        expect(JSON.stringify(options.Cmd)).not.toContain(PASSWORD)
        expect(options.Env).toContain(`PGPASSWORD=${PASSWORD}`)
        expect(options.HostConfig?.Mounts).toEqual([
            {
                Type: 'volume',
                Source: 'deployer-db-backups',
                Target: '/backups',
                ReadOnly: true,
            },
        ])
    })
})

describe('metadata', () => {
    it('round-trips one sidecar and skips a corrupt line in a list', () => {
        expect(
            parsePlatformDbBackupMetadata(JSON.stringify(metadata()))
        ).toEqual(metadata())
        const lines = [
            JSON.stringify(
                metadata({
                    id: BACKUP_ID,
                    createdAt: '2026-01-01T00:00:00.000Z',
                })
            ),
            '{ not json',
            JSON.stringify(
                metadata({
                    id: '44444444-4444-4444-8444-444444444444',
                    createdAt: '2026-01-02T00:00:00.000Z',
                })
            ),
        ].join('\n')
        expect(parsePlatformDbBackupMetadataLines(lines)).toHaveLength(2)
    })

    it('parses size and checksum outputs', () => {
        expect(parseSizeBytes(' 1024 ')).toBe(1024)
        expect(parseSizeBytes('nope')).toBeNull()
        expect(
            parseSha256(
                'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  /backups/x.dump'
            )
        ).toBe(
            'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
        )
        expect(parseSha256('nope')).toBeNull()
    })

    it('lists sidecars with find, not a shell', () => {
        const options = buildPlatformDbListMetadataContainer()
        expect(options.Cmd?.slice(0, 4)).toEqual([
            'find',
            '/backups',
            '-name',
            '*.json',
        ])
        expect(options.HostConfig?.NetworkMode).toBe('none')
    })
})

describe('retention', () => {
    const backup = (
        id: string,
        hoursAgo: number,
        status: 'completed' | 'failed' | 'creating'
    ) =>
        metadata({
            id,
            status,
            createdAt: new Date(
                Date.parse('2026-01-10T00:00:00.000Z') - hoursAgo * 3_600_000
            ).toISOString(),
        })

    it('deletes completed backups beyond the newest N', () => {
        const backups = Array.from({ length: 9 }, (_, index) =>
            backup(
                `0000000${String(index)}-0000-4000-8000-000000000000`,
                index,
                'completed'
            )
        )
        expect(planPlatformDbBackupRetention(backups, 7).sort()).toEqual(
            [backups[7]?.id, backups[8]?.id].sort()
        )
    })

    it('never deletes the newest completed backup, even with keep 0', () => {
        const backups = [
            backup('10000000-0000-4000-8000-000000000000', 0, 'completed'),
            backup('20000000-0000-4000-8000-000000000000', 1, 'completed'),
        ]
        expect(planPlatformDbBackupRetention(backups, 0)).toEqual([
            '20000000-0000-4000-8000-000000000000',
        ])
    })

    it('removes failed sidecars but leaves an in-flight one alone', () => {
        const failures = [
            backup('30000000-0000-4000-8000-000000000000', 0, 'failed'),
            backup('40000000-0000-4000-8000-000000000000', 1, 'failed'),
            backup('50000000-0000-4000-8000-000000000000', 0, 'creating'),
        ]
        expect(planPlatformDbBackupRetention(failures, 7).sort()).toEqual(
            [
                '30000000-0000-4000-8000-000000000000',
                '40000000-0000-4000-8000-000000000000',
            ].sort()
        )
    })
})

describe('safe errors', () => {
    it('redacts the password, URL credentials and PGPASSWORD assignments', () => {
        const message = safePlatformDbBackupError(
            `pg_dump: error: connection to postgresql://deployer:${PASSWORD}@global-db failed; PGPASSWORD=${PASSWORD}`,
            PASSWORD
        )
        expect(message).not.toContain(PASSWORD)
        expect(message).toContain('[redacted]')
    })

    it('bounds a long error and gives an empty one a sentence', () => {
        expect(safePlatformDbBackupError('', PASSWORD)).toBe(
            'the command exited without output'
        )
        expect(
            safePlatformDbBackupError('x'.repeat(2000), PASSWORD).length
        ).toBeLessThanOrEqual(801)
    })
})
