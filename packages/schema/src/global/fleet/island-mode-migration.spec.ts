import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { islandModeTransitions } from './island-mode'

const migrationName = '20261216024200_0401_island_mode_transitions'
const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((entry) => entry.name === migrationName)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const config = getTableConfig(islandModeTransitions)

const names = (items: readonly unknown[]) =>
    items
        .map((item) => {
            const entry = item as {
                name?: string
                config?: { name?: string }
            }
            return entry.name ?? entry.config?.name ?? ''
        })
        .sort()

describe('0401 island mode transitions migration', () => {
    it('ships in slot 0401 after 0367 with ordered unique migration names', () => {
        expect(migration?.name).toBe(migrationName)
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE INDEX IF NOT EXISTS')
        const list = migrations.map((entry) => entry.name)
        expect(new Set(list).size).toBe(list.length)
        expect(list).toEqual([...list].sort((a, b) => a.localeCompare(b)))
        const slot = list.indexOf(migrationName)
        expect(slot).toBeGreaterThanOrEqual(0)
        expect(
            list.findIndex((name) => name.endsWith('_0367_inbound_webhooks'))
        ).toBeLessThan(slot)
        expect(list.filter((name) => name.includes('_0401_'))).toEqual([
            migrationName,
        ])
    })

    it('creates the transition ledger with bounded counts, states and reason', () => {
        expect(flat).toContain(
            'CREATE TABLE IF NOT EXISTS "island_mode_transitions"'
        )
        expect(flat).toContain(
            "\"island_mode_transitions_state_check\" CHECK (\"state\" IN ('connected', 'degraded', 'islanded'))"
        )
        expect(flat).toContain(
            '"island_mode_transitions_previous_state_check" CHECK ("previous_state" IS NULL OR "previous_state" IN (\'connected\', \'degraded\', \'islanded\'))'
        )
        expect(flat).toContain(
            '"island_mode_transitions_roster_peer_count_check" CHECK ("roster_peer_count" >= 0)'
        )
        expect(flat).toContain(
            '"island_mode_transitions_reachable_peer_count_check" CHECK ("reachable_peer_count" >= 0)'
        )
        expect(flat).toContain(
            '"island_mode_transitions_quorum_required_check" CHECK ("quorum_required" IS NULL OR "quorum_required" >= 0)'
        )
        expect(flat).toContain(
            '"island_mode_transitions_organization_id_check" CHECK (char_length("organization_id") BETWEEN 1 AND 64)'
        )
        expect(flat).toContain(
            '"island_mode_transitions_node_id_check" CHECK (char_length("node_id") BETWEEN 1 AND 200)'
        )
        expect(flat).toContain(
            '"island_mode_transitions_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 1000)'
        )
        expect(flat).toContain(
            '"island_mode_transitions_details_check" CHECK (jsonb_typeof("details") = \'object\' AND pg_column_size("details") <= 32768)'
        )
        expect(flat).toContain(
            `"island_mode_transitions_org_node_observed_idx" ON "island_mode_transitions" ("organization_id", "node_id", "observed_at")`
        )
        expect(flat).toContain(`"details" jsonb DEFAULT '{}'::jsonb NOT NULL`)
        expect(flat).toContain(
            `"observed_at" timestamptz DEFAULT now() NOT NULL`
        )
        expect(flat).toContain(
            `"created_at" timestamptz DEFAULT now() NOT NULL`
        )
    })

    it('mirrors every Drizzle column, index and check', () => {
        expect(config.name).toBe('island_mode_transitions')
        expect(names(config.columns)).toEqual([
            'created_at',
            'details',
            'id',
            'node_id',
            'observed_at',
            'organization_id',
            'previous_state',
            'quorum_required',
            'reachable_peer_count',
            'reason',
            'roster_peer_count',
            'state',
        ])
        expect(names(config.indexes)).toEqual([
            'island_mode_transitions_org_node_observed_idx',
        ])
        expect(names(config.checks)).toEqual([
            'island_mode_transitions_details_check',
            'island_mode_transitions_node_id_check',
            'island_mode_transitions_organization_id_check',
            'island_mode_transitions_previous_state_check',
            'island_mode_transitions_quorum_required_check',
            'island_mode_transitions_reachable_peer_count_check',
            'island_mode_transitions_reason_check',
            'island_mode_transitions_roster_peer_count_check',
            'island_mode_transitions_state_check',
        ])
    })

    it('stores no credential or token columns', () => {
        const denied =
            /password|passwd|secret|private_key|credential|api_key|access_token|refresh_token/i
        for (const column of names(config.columns)) {
            expect(column).not.toMatch(denied)
        }
        expect(rawSql).not.toMatch(
            /"(password|secret|private_key|credential|api_key|access_token|refresh_token)"/i
        )
    })
})
