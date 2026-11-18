import { describe, expect, it } from 'vitest'

import {
    MANAGED_DATABASE_OVERLAY,
    buildManagedDatabaseSpec,
    databaseConnectionString,
    databaseDumpCommand,
    managedDatabaseVolumeName,
} from './managed-database.rules'

const base = {
    serviceName: 'db-1234-postgres',
    image: 'postgres:16-alpine',
    port: 5432,
    volumeName: 'deployer-db-abc',
    databaseName: 'app',
    username: 'app',
    password: 'p@ss word',
}

describe('buildManagedDatabaseSpec', () => {
    it('runs one replica on a persistent volume, without a host publish', () => {
        const spec = buildManagedDatabaseSpec({ ...base, engine: 'postgres' })
        expect(spec.replicas).toBe(1)
        expect(spec.mounts).toEqual([
            {
                type: 'volume',
                source: 'deployer-db-abc',
                target: '/var/lib/postgresql/data',
                readOnly: false,
            },
        ])
        expect(spec.endpointPorts).toEqual([])
        expect(spec.networks[0]?.target).toBe(MANAGED_DATABASE_OVERLAY)
        // The data directory is exclusive: a start-first update would corrupt it.
        expect(spec.updateConfig.order).toBe('stop-first')
    })

    it('publishes a port only when asked', () => {
        const spec = buildManagedDatabaseSpec({
            ...base,
            engine: 'postgres',
            publicPort: 15432,
        })
        expect(spec.endpointPorts).toEqual([
            {
                targetPort: 5432,
                publishedPort: 15432,
                protocol: 'tcp',
                publishMode: 'ingress',
            },
        ])
    })

    it('maps each engine to its own env, path and healthcheck', () => {
        const redis = buildManagedDatabaseSpec({
            ...base,
            engine: 'redis',
            serviceName: 'db-redis',
            port: 6379,
        })
        expect(redis.env).toEqual(['REDIS_PASSWORD=p@ss word'])
        expect(redis.args).toEqual([
            'redis-server',
            '--requirepass',
            'p@ss word',
            '--appendonly',
            'yes',
        ])
        expect(redis.mounts[0]?.target).toBe('/data')

        const mongo = buildManagedDatabaseSpec({ ...base, engine: 'mongodb' })
        expect(mongo.mounts[0]?.target).toBe('/data/db')
        expect(mongo.env).toContain('MONGO_INITDB_ROOT_PASSWORD=p@ss word')
    })
})

describe('managed database names', () => {
    it('derives a stable volume name from the service id', () => {
        expect(managedDatabaseVolumeName('abcd-ef01-2345')).toBe(
            'deployer-db-abcdef012345'
        )
    })
})

describe('databaseConnectionString', () => {
    it('encodes credentials and uses the engine scheme', () => {
        expect(
            databaseConnectionString({
                engine: 'postgres',
                host: 'db-1234-postgres',
                port: 5432,
                databaseName: 'app',
                username: 'app',
                password: 'p@ss word',
            })
        ).toBe('postgresql://app:p%40ss%20word@db-1234-postgres:5432/app')

        expect(
            databaseConnectionString({
                engine: 'redis',
                host: 'redis',
                port: 6379,
                databaseName: '0',
                username: 'default',
                password: 'secret',
            })
        ).toBe('redis://:secret@redis:6379')
    })
})

describe('databaseDumpCommand', () => {
    it('dumps to a file and fails the exec when the dump fails', () => {
        for (const engine of [
            'postgres',
            'mysql',
            'mariadb',
            'mongodb',
            'redis',
        ] as const) {
            const [shell, flag, script] = databaseDumpCommand(engine)
            expect(shell).toBe('sh')
            expect(flag).toBe('-c')
            // `cmd | base64` reports base64's status, so a dump that died
            // halfway looked like a successful one. The dump lands in a file
            // first and its own exit status decides the exec.
            expect(script).not.toContain('| base64')
            expect(script).toContain('set -e')
            expect(script).toContain('base64 "/tmp/deployer-backup.dump"')
            expect(script).toContain('|| { cat')
        }
    })
})
