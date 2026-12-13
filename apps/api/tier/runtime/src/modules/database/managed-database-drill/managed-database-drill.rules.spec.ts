import { describe, expect, it } from 'vitest'

import {
    managedDatabaseDrillDatabase,
    parseManagedDatabaseDrillProbe,
    planManagedDatabaseDrill,
    safeManagedDatabaseDrillError,
    supportsManagedDatabaseDrill,
} from './managed-database-drill.rules'

const SCRATCH = 'deployer_drill_abc123def4567890'

describe('managed-database restore-drill rules', () => {
    it('generates only a grammar the engine accepts and refuses anything else', () => {
        expect(managedDatabaseDrillDatabase('abc123def4567890')).toBe(SCRATCH)
        expect(() => managedDatabaseDrillDatabase('not a database!')).toThrow()
    })

    it('builds an idempotent Postgres create, a stdin restore, a probe and a drop', () => {
        const plan = planManagedDatabaseDrill({
            engine: 'postgres',
            scratch: SCRATCH,
            databaseName: 'app',
            dumpBase64: 'ZHVtcA==',
        })
        expect(plan.ok).toBe(true)
        if (!plan.ok) return
        expect(plan.steps.map((step) => step.id)).toEqual([
            'create',
            'restore',
            'probe',
            'drop',
        ])
        const create = plan.steps[0]
        expect(create?.cmd.join(' ')).toContain('dropdb --if-exists')
        expect(create?.cmd.join(' ')).toContain('createdb')
        expect(plan.steps[1]?.input).toBe('ZHVtcA==')
        expect(plan.steps[1]?.cmd.join(' ')).toContain('pg_restore')
        // The password is read from the container's own environment, never argv.
        expect(
            plan.steps.map((step) => step.cmd.join(' ')).join(' ')
        ).not.toContain('PGPASSWORD=')
    })

    it('uses the root account to create and drop a MySQL scratch database', () => {
        const plan = planManagedDatabaseDrill({
            engine: 'mysql',
            scratch: SCRATCH,
            databaseName: 'app',
            dumpBase64: 'ZHVtcA==',
        })
        expect(plan.ok).toBe(true)
        if (!plan.ok) return
        expect(plan.steps[0]?.cmd.join(' ')).toContain('MYSQL_ROOT_PASSWORD')
        expect(plan.steps[1]?.cmd.join(' ')).toContain('base64 -d | mysql')
        expect(plan.steps[3]?.cmd.join(' ')).toContain('DROP DATABASE')
    })

    it('restores a mongodump archive under a scratch namespace', () => {
        const plan = planManagedDatabaseDrill({
            engine: 'mongodb',
            scratch: SCRATCH,
            databaseName: 'app',
            dumpBase64: 'ZHVtcA==',
        })
        expect(plan.ok).toBe(true)
        if (!plan.ok) return
        expect(plan.steps[0]?.cmd.join(' ')).toContain('--nsFrom')
        expect(plan.steps[0]?.cmd.join(' ')).toContain('--nsTo')
        expect(plan.steps.map((step) => step.id)).toEqual([
            'restore',
            'probe',
            'drop',
        ])
    })

    it('refuses Redis without pretending a scratch restore exists', () => {
        expect(supportsManagedDatabaseDrill('redis')).toBe(false)
        const plan = planManagedDatabaseDrill({
            engine: 'redis',
            scratch: SCRATCH,
            databaseName: '0',
            dumpBase64: 'ZHVtcA==',
        })
        expect(plan.ok).toBe(false)
        if (plan.ok) return
        expect(plan.reason).toContain('Redis')
    })

    it('parses the per-engine probes and rejects an unparseable answer', () => {
        expect(
            parseManagedDatabaseDrillProbe('postgres', 'noise\n12|340\n')
        ).toEqual({ tableCount: 12, rowCount: 340 })
        expect(parseManagedDatabaseDrillProbe('mysql', '12\t340\n')).toEqual({
            tableCount: 12,
            rowCount: 340,
        })
        expect(
            parseManagedDatabaseDrillProbe(
                'mongodb',
                '{"tables":3,"rows":44}\n'
            )
        ).toEqual({ tableCount: 3, rowCount: 44 })
        expect(parseManagedDatabaseDrillProbe('postgres', 'oops')).toBeNull()
    })

    it('bounds and redacts a failure sentence', () => {
        const message = safeManagedDatabaseDrillError(
            `pg_restore: error PGPASSWORD=${'x'.repeat(50)} password=super-secret`,
            'super-secret'
        )
        expect(message).not.toContain('super-secret')
        expect(message).toContain('[redacted]')
        expect(message.length).toBeLessThanOrEqual(801)
    })
})
