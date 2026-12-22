import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'

import { LOCAL_MIGRATIONS_DIR } from '../migrations'

import {
    canaryUpgradeAgentStep,
    canaryUpgradeEvent,
    canaryUpgradeRollout,
    canaryUpgradeSigningKey,
} from './canary-upgrade'

const migrationFile = '0019_canary_upgrade.sql'
const migrationPath = join(LOCAL_MIGRATIONS_DIR, migrationFile)
const rawSql = existsSync(migrationPath)
    ? readFileSync(migrationPath, 'utf8')
    : ''
const flat = rawSql.replace(/\s+/g, ' ').trim()
const localFiles = readdirSync(LOCAL_MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()

describe('0019 canary_upgrade local migration', () => {
    it('exists and is ordered after 0018', () => {
        expect(existsSync(migrationPath)).toBe(true)
        expect(localFiles).toContain(migrationFile)
        const previous = localFiles.indexOf('0018_deployed_release.sql')
        const slot = localFiles.indexOf(migrationFile)
        expect(previous).toBeGreaterThanOrEqual(0)
        expect(slot).toBeGreaterThan(previous)
    })

    it('uses idempotent DDL with statement breakpoints', () => {
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
    })

    it('creates the rollout, step, event and signing-key tables', () => {
        for (const table of [
            'canary_upgrade_rollout',
            'canary_upgrade_agent_step',
            'canary_upgrade_event',
            'canary_upgrade_signing_key',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS \`${table}\``)
        }
        expect(flat).toContain('`soak_ms` integer NOT NULL')
        expect(flat).toContain('`preauthorized_rollback_json` text')
        expect(flat).toContain('`private_key_pem` text NOT NULL')
    })

    it('creates the unique and lookup indexes', () => {
        for (const index of [
            'canary_upgrade_rollout_updated_at_idx',
            'canary_upgrade_agent_step_rollout_node_uidx',
            'canary_upgrade_event_rollout_seq_uidx',
            'canary_upgrade_signing_key_active_idx',
        ]) {
            expect(flat).toContain(`\`${index}\``)
        }
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS `canary_upgrade_agent_step_rollout_node_uidx` ON `canary_upgrade_agent_step` (`rollout_id`, `node_id`)'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS `canary_upgrade_event_rollout_seq_uidx` ON `canary_upgrade_event` (`rollout_id`, `seq`)'
        )
    })

    it('mirrors every Drizzle table column in the migration', () => {
        const tables = [
            canaryUpgradeRollout,
            canaryUpgradeAgentStep,
            canaryUpgradeEvent,
            canaryUpgradeSigningKey,
        ]
        for (const table of tables) {
            const config = getTableConfig(table)
            for (const column of config.columns) {
                expect(flat).toContain(`\`${column.name}\``)
            }
        }
    })
})
