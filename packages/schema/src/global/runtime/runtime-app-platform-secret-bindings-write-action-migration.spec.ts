import { readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { runtimeAppStepUpProofs } from './runtime-app-platform-secret-bindings'

const MIGRATION_NAME = '20261216021400_0373_runtime_app_step_up_write_action'
const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find(
    (candidate) => candidate.name === MIGRATION_NAME
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

describe('0373 runtime app step-up write action migration', () => {
    it('ships at slot 0373 with ordered unique global migrations', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe(MIGRATION_NAME)
        expect(basename(dirname(migration?.sqlPath ?? ''))).toBe(MIGRATION_NAME)
        expect(basename(migration?.sqlPath ?? '')).toBe('migration.sql')
        const names = migrations.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
        const index = names.indexOf(MIGRATION_NAME)
        expect(
            names.findIndex((name) => name.endsWith('_0367_inbound_webhooks'))
        ).toBeLessThan(index)
        expect(
            names.findIndex((name) =>
                name.endsWith('_0378_status_domain_routing')
            )
        ).toBeGreaterThan(index)
    })

    it('idempotently widens the proof action check to include secret.write', () => {
        expect(raw).toContain('--> statement-breakpoint')
        expect(flat).toContain(
            'ALTER TABLE "runtime_app_step_up_proofs" DROP CONSTRAINT IF EXISTS "runtime_app_step_up_proofs_action_check"'
        )
        expect(flat).toContain(
            'ALTER TABLE "runtime_app_step_up_proofs" ADD CONSTRAINT "runtime_app_step_up_proofs_action_check"'
        )
        for (const action of [
            'secret.resolve',
            'secret.bind',
            'secret.reveal',
            'secret.write',
        ]) {
            expect(flat).toContain(`'${action}'`)
        }
        expect(
            getTableConfig(runtimeAppStepUpProofs).checks.map(
                (entry) => entry.name
            )
        ).toContain('runtime_app_step_up_proofs_action_check')
    })
})
