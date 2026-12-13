import { describe, expect, it } from 'vitest'

import {
    DATABASE_RESIZE_BOUNDS,
    databaseEngineOfImage,
    databaseHealthStatusOf,
    databaseImageMajor,
    databasePingCommand,
    databaseResourceShape,
    databaseRestoreCommand,
    databaseRestoreProbeCommand,
    parseDatabaseConnectionStats,
    parseRestoreProbeCount,
    resizeBoundsViolation,
} from './database-lifecycle.rules'

describe('resizeBoundsViolation', () => {
    it('accepts the exact bounds', () => {
        expect(
            resizeBoundsViolation({
                cpuMillicores: DATABASE_RESIZE_BOUNDS.minCpuMillicores,
                memoryMb: DATABASE_RESIZE_BOUNDS.minMemoryMb,
            })
        ).toBeNull()
        expect(
            resizeBoundsViolation({
                cpuMillicores: DATABASE_RESIZE_BOUNDS.maxCpuMillicores,
                memoryMb: DATABASE_RESIZE_BOUNDS.maxMemoryMb,
            })
        ).toBeNull()
        expect(
            resizeBoundsViolation({ cpuMillicores: 2000, memoryMb: 2048 })
        ).toBeNull()
    })

    it('refuses cpu below and above the bounds, naming the field', () => {
        expect(
            resizeBoundsViolation({ cpuMillicores: 99, memoryMb: 512 })
        ).toMatch(/cpuMillicores/)
        expect(
            resizeBoundsViolation({ cpuMillicores: 8001, memoryMb: 512 })
        ).toMatch(/cpuMillicores/)
    })

    it('refuses memory below and above the bounds, naming the field', () => {
        expect(
            resizeBoundsViolation({ cpuMillicores: 1000, memoryMb: 127 })
        ).toMatch(/memoryMb/)
        expect(
            resizeBoundsViolation({ cpuMillicores: 1000, memoryMb: 65_537 })
        ).toMatch(/memoryMb/)
    })

    it('refuses non-integer values instead of rounding them into bounds', () => {
        expect(
            resizeBoundsViolation({ cpuMillicores: 1000.5, memoryMb: 512 })
        ).toMatch(/cpuMillicores/)
        expect(
            resizeBoundsViolation({ cpuMillicores: 1000, memoryMb: 512.25 })
        ).toMatch(/memoryMb/)
    })
})

describe('databaseResourceShape', () => {
    it('sets limits and reservations from one millicore/MiB pair', () => {
        const shape = databaseResourceShape({
            cpuMillicores: 2000,
            memoryMb: 2048,
        })
        expect(shape.limits).toEqual({
            nanoCpus: 2_000_000_000,
            memoryBytes: 2048 * 1024 * 1024,
        })
        expect(shape.reservations).toEqual(shape.limits)
    })
})

describe('databaseEngineOfImage', () => {
    it('names the engine from the repository, registry-free', () => {
        expect(databaseEngineOfImage('postgres:16-alpine')).toBe('postgres')
        expect(databaseEngineOfImage('mysql:8.4')).toBe('mysql')
        expect(databaseEngineOfImage('mariadb:11')).toBe('mariadb')
        expect(databaseEngineOfImage('mongo:7')).toBe('mongodb')
        expect(databaseEngineOfImage('redis:7-alpine')).toBe('redis')
    })

    it('reads through a registry prefix, including a registry port', () => {
        expect(databaseEngineOfImage('ghcr.io/acme/postgres:16')).toBe(
            'postgres'
        )
        expect(databaseEngineOfImage('localhost:5000/postgres:16')).toBe(
            'postgres'
        )
    })

    it('returns null for a non-database image instead of guessing', () => {
        expect(databaseEngineOfImage('nginx:1.27')).toBeNull()
        expect(databaseEngineOfImage('')).toBeNull()
    })
})

describe('databaseImageMajor', () => {
    it('reads the leading number of the tag', () => {
        expect(databaseImageMajor('postgres:16-alpine')).toBe(16)
        expect(databaseImageMajor('postgres:16.4')).toBe(16)
        expect(databaseImageMajor('mysql:8.4')).toBe(8)
        expect(databaseImageMajor('mongo:7')).toBe(7)
        expect(databaseImageMajor('redis:7-alpine')).toBe(7)
    })

    it('does not read a registry port as the major', () => {
        expect(databaseImageMajor('localhost:5000/postgres:16')).toBe(16)
        expect(databaseImageMajor('ghcr.io/acme/postgres:17')).toBe(17)
    })

    it('returns null when no major is named, never a guess', () => {
        expect(databaseImageMajor('postgres')).toBeNull()
        expect(databaseImageMajor('postgres:latest')).toBeNull()
        expect(databaseImageMajor('postgres@sha256:abc123')).toBeNull()
    })
})

describe('databaseHealthStatusOf', () => {
    it('is ready only when a running task answered the probe', () => {
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'running',
                desiredReplicas: 1,
                runningReplicas: 1,
                probeOk: true,
            })
        ).toBe('ready')
    })

    it('is unreachable when a running task did not answer the probe', () => {
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'running',
                desiredReplicas: 1,
                runningReplicas: 1,
                probeOk: false,
            })
        ).toBe('unreachable')
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'running',
                desiredReplicas: 1,
                runningReplicas: 1,
                probeOk: null,
            })
        ).toBe('unreachable')
    })

    it('is starting while a provisioning database has a task that has not answered', () => {
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'provisioning',
                desiredReplicas: 1,
                runningReplicas: 1,
                probeOk: false,
            })
        ).toBe('starting')
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'provisioning',
                desiredReplicas: 1,
                runningReplicas: 0,
                probeOk: null,
            })
        ).toBe('starting')
    })

    it('never echoes the recorded status alone when no task runs', () => {
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'stopped',
                desiredReplicas: 0,
                runningReplicas: 0,
                probeOk: null,
            })
        ).toBe('stopped')
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'removing',
                desiredReplicas: 0,
                runningReplicas: 0,
                probeOk: null,
            })
        ).toBe('stopped')
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'failed',
                desiredReplicas: 1,
                runningReplicas: 0,
                probeOk: null,
            })
        ).toBe('failed')
        expect(
            databaseHealthStatusOf({
                recordedStatus: 'running',
                desiredReplicas: 1,
                runningReplicas: 0,
                probeOk: null,
            })
        ).toBe('unreachable')
    })
})

describe('engine commands', () => {
    it('gives every engine an in-container ping', () => {
        for (const engine of [
            'postgres',
            'mysql',
            'mariadb',
            'mongodb',
            'redis',
        ] as const) {
            const command = databasePingCommand(engine)
            expect(command[0]).toBe('sh')
            expect(command[1]).toBe('-c')
            expect(command[2]?.length).toBeGreaterThan(0)
        }
        expect(databasePingCommand('postgres').join(' ')).toContain(
            'pg_isready'
        )
        expect(databasePingCommand('redis').join(' ')).toContain('redis-cli')
    })

    it('refuses a Redis restore instead of pretending a logical restore exists', () => {
        const command = databaseRestoreCommand('redis')
        expect(command.supported).toBe(false)
        if (!command.supported) {
            expect(command.reason).toMatch(/Redis/)
        }
        expect(databaseRestoreProbeCommand('redis')).toBeNull()
    })

    it('supports a logical restore for the SQL and Mongo engines', () => {
        expect(databaseRestoreCommand('postgres')).toMatchObject({
            supported: true,
        })
        const mysql = databaseRestoreCommand('mysql')
        expect(mysql.supported).toBe(true)
        if (mysql.supported) {
            expect(mysql.command.join(' ')).toContain('mysql')
        }
        expect(databaseRestoreProbeCommand('postgres')).not.toBeNull()
    })
})

describe('connection and probe parsing', () => {
    it('parses the postgres and redis `active|max` line', () => {
        expect(parseDatabaseConnectionStats('postgres', '3|100')).toEqual({
            active: 3,
            max: 100,
        })
        expect(parseDatabaseConnectionStats('redis', '7|10000\n')).toEqual({
            active: 7,
            max: 10000,
        })
    })

    it('parses the mysql status rows', () => {
        const output = 'Threads_connected\t5\nmax_connections\t151\n'
        expect(parseDatabaseConnectionStats('mysql', output)).toEqual({
            active: 5,
            max: 151,
        })
    })

    it('parses the mongodb serverStatus connections JSON', () => {
        expect(
            parseDatabaseConnectionStats(
                'mongodb',
                JSON.stringify({ current: 4, available: 96 })
            )
        ).toEqual({ active: 4, max: 100 })
    })

    it('returns null for unreadable output instead of inventing counts', () => {
        expect(parseDatabaseConnectionStats('postgres', 'nope')).toBeNull()
        expect(parseDatabaseConnectionStats('mongodb', '{}')).toBeNull()
    })

    it('reads the restore probe count from the last line', () => {
        expect(parseRestoreProbeCount('warnings\n12\n')).toBe(12)
        expect(parseRestoreProbeCount('')).toBeNull()
        expect(parseRestoreProbeCount('not-a-number')).toBeNull()
    })
})
