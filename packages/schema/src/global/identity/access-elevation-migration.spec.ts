import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import { accessElevations } from './elevation'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0383_access_elevations')
)
const sql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = sql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
        hasDefault: column.hasDefault,
    }))

const checkNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => entry.name)

const indexNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((entry) => entry.config.name)

describe('0383 access elevations migration', () => {
    it('ships at slot 0383 after 0367 with a unique ordered name', () => {
        expect(migration?.name).toBe('20261216022400_0383_access_elevations')
        const names = migrations.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
        const indexOf = (name: string) =>
            migrations.findIndex((candidate) => candidate.name.endsWith(name))
        expect(indexOf('_0383_access_elevations')).toBeGreaterThan(
            indexOf('_0367_inbound_webhooks')
        )
    })

    it('is idempotent and creates the table with constraints and FKs', () => {
        expect(sql).toContain('--> statement-breakpoint')
        expect(sql.split('CREATE TABLE IF NOT EXISTS').length - 1).toBe(1)
        expect(flat).toContain('CREATE TABLE IF NOT EXISTS "access_elevations"')
        for (const column of [
            '"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL',
            '"organization_id" text NOT NULL',
            '"requester_id" text NOT NULL',
            '"action_type" text NOT NULL',
            '"permissions" jsonb DEFAULT \'[]\'::jsonb NOT NULL',
            '"role_id" uuid',
            '"scope_type" text NOT NULL',
            '"scope_id" text',
            '"reason" text NOT NULL',
            '"break_glass" boolean DEFAULT false NOT NULL',
            '"status" text DEFAULT \'pending\' NOT NULL',
            '"approval_request_id" uuid',
            '"grant_id" uuid',
            '"step_up_proof_id" uuid',
            '"action_hash" text NOT NULL',
            '"resource_hash" text NOT NULL',
            '"ttl_sec" integer NOT NULL',
            '"expires_at" timestamp with time zone NOT NULL',
            '"activated_at" timestamp with time zone',
            '"revoked_at" timestamp with time zone',
            '"revoked_by" text',
            '"created_at" timestamp with time zone DEFAULT now() NOT NULL',
            '"updated_at" timestamp with time zone DEFAULT now() NOT NULL',
        ]) {
            expect(flat).toContain(column)
        }
        expect(flat).toContain(
            `"access_elevations_status_check" CHECK ("status" IN ('pending', 'active', 'revoked', 'expired', 'denied'))`
        )
        expect(flat).toContain(
            `"access_elevations_scope_type_check" CHECK ("scope_type" IN ('platform', 'project', 'group', 'environment', 'service', 'node', 'node_selector'))`
        )
        expect(flat).toContain(
            `"access_elevations_ttl_check" CHECK ("ttl_sec" BETWEEN 60 AND 3600)`
        )
        expect(flat).toContain(
            `"access_elevations_break_glass_ttl_check" CHECK ("break_glass" = false OR "ttl_sec" <= 1800)`
        )
        expect(flat).toContain(
            `"access_elevations_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE cascade`
        )
        expect(flat).toContain(
            `"access_elevations_role_id_authz_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "authz_roles"("id") ON DELETE restrict`
        )
        expect(flat).toContain(
            `"access_elevations_approval_request_id_access_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "access_requests"("id") ON DELETE set null`
        )
        expect(flat).toContain(
            `"access_elevations_grant_id_authz_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "authz_grants"("id") ON DELETE set null`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "access_elevations_org_status_idx" ON "access_elevations" ("organization_id", "status")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "access_elevations_requester_idx" ON "access_elevations" ("requester_id")`
        )
    })

    it('mirrors the Drizzle table, checks and indexes', () => {
        expect(columnsOf(accessElevations)).toEqual(
            expect.arrayContaining([
                { name: 'id', notNull: true, hasDefault: true },
                { name: 'organization_id', notNull: true, hasDefault: false },
                { name: 'requester_id', notNull: true, hasDefault: false },
                { name: 'action_type', notNull: true, hasDefault: false },
                { name: 'permissions', notNull: true, hasDefault: true },
                { name: 'role_id', notNull: false, hasDefault: false },
                { name: 'scope_type', notNull: true, hasDefault: false },
                { name: 'scope_id', notNull: false, hasDefault: false },
                { name: 'reason', notNull: true, hasDefault: false },
                { name: 'break_glass', notNull: true, hasDefault: true },
                { name: 'status', notNull: true, hasDefault: true },
                {
                    name: 'approval_request_id',
                    notNull: false,
                    hasDefault: false,
                },
                { name: 'grant_id', notNull: false, hasDefault: false },
                { name: 'step_up_proof_id', notNull: false, hasDefault: false },
                { name: 'action_hash', notNull: true, hasDefault: false },
                { name: 'resource_hash', notNull: true, hasDefault: false },
                { name: 'ttl_sec', notNull: true, hasDefault: false },
                { name: 'expires_at', notNull: true, hasDefault: false },
                { name: 'activated_at', notNull: false, hasDefault: false },
                { name: 'revoked_at', notNull: false, hasDefault: false },
                { name: 'revoked_by', notNull: false, hasDefault: false },
                { name: 'created_at', notNull: true, hasDefault: true },
                { name: 'updated_at', notNull: true, hasDefault: true },
            ])
        )
        expect(checkNamesOf(accessElevations)).toEqual(
            expect.arrayContaining([
                'access_elevations_status_check',
                'access_elevations_scope_type_check',
                'access_elevations_ttl_check',
                'access_elevations_break_glass_ttl_check',
            ])
        )
        expect(indexNamesOf(accessElevations)).toEqual(
            expect.arrayContaining([
                'access_elevations_org_status_idx',
                'access_elevations_requester_idx',
            ])
        )
    })
})
