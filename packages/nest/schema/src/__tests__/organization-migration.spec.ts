import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { apikey, session } from '../global/identity/auth'
import {
    DEFAULT_ORGANIZATION_ID,
    organization,
    organizationInvitation,
    organizationMember,
    organizationRoleBinding,
} from '../global/identity/organization'
import { apiKeys, projects, services } from '../global/project/deployment'
import {
    environmentVariables,
    environments,
} from '../global/project/environment'
import { groups } from '../global/project/group'
import { variableGroups } from '../global/project/variable-group'
import { deployments } from '../global/runtime/deployment'
import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../migrations'

/**
 * B01 tenancy: the migration chain and the Drizzle declarations must agree.
 *
 * ── WHAT IS ASSERTED ───────────────────────────────────────────────────────
 * No Postgres runs in this workspace, so the migration text is the executable
 * artifact under test: the default tenant seed, the eight NOT NULL tenant
 * columns (and their parent-derived backfills), the membership mapping and the
 * cross-tenant propagation triggers. The Drizzle side is checked separately:
 * the SQL table names are singular (so the schema-boundary lint can map the
 * export), the columns are NOT NULL with no default, and `apikey` is nullable
 * because Better Auth writes it.
 */

const migration = (suffix: string) => {
    const found = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
        (candidate) => candidate.name.endsWith(suffix)
    )
    expect(found, `migration ${suffix} is missing`).toBeDefined()
    return found!
}

const readMigration = (suffix: string): string =>
    readFileSync(migration(suffix).sqlPath, 'utf8')

const organizationsSql = readMigration('_0119_organization')
const tenantColumnsSql = readMigration('_0120_tenant_columns')
const tenantConstraintsSql = readMigration('_0121_tenant_constraints')

/** Whitespace-insensitive view, for assertions that span formatting. */
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

const TENANT_TABLES = [
    'projects',
    'groups',
    'services',
    'environments',
    'deployments',
    'variable_groups',
    'environment_variables',
    'api_keys',
] as const

const CHILD_TABLES = [
    'services',
    'environments',
    'deployments',
    'environment_variables',
] as const

const organizationColumn = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.find(
        (column) => column.name === 'organization_id'
    )

describe('B01 tenancy migrations', () => {
    const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
    const findIndex = (suffix: string) =>
        migrations.findIndex((candidate) => candidate.name.endsWith(suffix))

    it('ships 0119, 0120 and 0121 in strictly increasing order', () => {
        const indexes = [
            findIndex('_0119_organization'),
            findIndex('_0120_tenant_columns'),
            findIndex('_0121_tenant_constraints'),
        ]
        expect(indexes).toEqual([...indexes].sort((a, b) => a - b))
        expect(new Set(indexes).size).toBe(3)
        expect(indexes[0]).toBeLessThan(indexes[1]!)
        expect(indexes[1]).toBeLessThan(indexes[2]!)
    })

    it('keeps the default organization id stable across SQL and app code', () => {
        expect(DEFAULT_ORGANIZATION_ID).toBe(
            '00000000-0000-0000-0000-000000000001'
        )
        expect(organizationsSql).toContain(DEFAULT_ORGANIZATION_ID)
        expect(tenantColumnsSql).toContain(DEFAULT_ORGANIZATION_ID)
        expect(tenantConstraintsSql).toContain(DEFAULT_ORGANIZATION_ID)
    })
})

describe('0119 organizations migration', () => {
    it('creates the four singular tenant tables', () => {
        for (const table of [
            'organization',
            'organization_member',
            'organization_invitation',
            'organization_role_binding',
        ]) {
            expect(organizationsSql).toContain(
                `CREATE TABLE IF NOT EXISTS "${table}"`
            )
        }
    })

    it('adds the session active-organization column and its guarded FK', () => {
        expect(flat(organizationsSql)).toContain(
            'ALTER TABLE "session" ADD COLUMN IF NOT EXISTS "active_organization_id" text'
        )
        expect(organizationsSql).toContain(
            'session_active_organization_id_organization_id_fk'
        )
        expect(organizationsSql).toMatch(/ON DELETE SET NULL/)
    })

    it('models membership, invitation status and the uniqueness rules', () => {
        expect(organizationsSql).toContain(
            'CONSTRAINT "organization_member_role_check"'
        )
        expect(organizationsSql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "organization_member_org_user_uidx"'
        )
        expect(organizationsSql).toContain(
            '"status" text DEFAULT \'pending\' NOT NULL'
        )
        expect(organizationsSql).toContain(
            "CHECK (\"status\" IN ('pending', 'accepted', 'declined', 'revoked', 'expired'))"
        )
        expect(organizationsSql).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "organization_invitation_pending_uidx"'
        )
        expect(flat(organizationsSql)).toContain(
            'WHERE "status" = \'pending\''
        )
    })

    it('seeds the stable default organization and records it in app_config', () => {
        expect(flat(organizationsSql)).toContain(
            `VALUES ('${DEFAULT_ORGANIZATION_ID}', 'Default', 'default', true)`
        )
        expect(organizationsSql).toContain('ON CONFLICT ("id") DO NOTHING')
        expect(organizationsSql).toContain(
            "'tenant.default_organization_id'"
        )
        expect(flat(organizationsSql)).toContain('to_json(o."id")::text')
        expect(flat(organizationsSql)).toContain(
            'ON CONFLICT ("key") DO NOTHING'
        )
    })
})

describe('0120 tenant columns migration', () => {
    it('adds organization_id to exactly the eight tenant tables', () => {
        const added = [
            ...tenantColumnsSql.matchAll(
                /ALTER TABLE "([a-z_]+)"\s+ADD COLUMN IF NOT EXISTS "organization_id"/g
            ),
        ].map((match) => match[1]!)

        expect(added).toHaveLength(TENANT_TABLES.length)
        expect([...added].sort()).toEqual([...TENANT_TABLES].sort())
    })

    it('backfills each table from its real parent, not a guess', () => {
        const sql = flat(tenantColumnsSql)

        for (const table of [
            'projects',
            'groups',
            'variable_groups',
            'api_keys',
        ]) {
            expect(sql).toContain(
                `UPDATE "${table}" SET "organization_id" = '${DEFAULT_ORGANIZATION_ID}' WHERE "organization_id" IS NULL`
            )
        }

        expect(sql).toContain(
            'UPDATE "services" s SET "organization_id" = p."organization_id" FROM "projects" p WHERE s."project_id" = p."id"'
        )
        expect(sql).toContain(
            'UPDATE "environments" e SET "organization_id" = p."organization_id" FROM "projects" p WHERE e."project_id" = p."id"'
        )
        expect(sql).toContain(
            'UPDATE "deployments" d SET "organization_id" = s."organization_id" FROM "services" s WHERE d."service_id" = s."id"'
        )
        expect(sql).toContain(
            'UPDATE "environment_variables" ev SET "organization_id" = e."organization_id" FROM "environments" e WHERE ev."environment_id" = e."id"'
        )
    })

    it('enforces NOT NULL, drops the migration default and adds restricted FKs', () => {
        expect(
            tenantColumnsSql.match(
                /ALTER COLUMN "organization_id" SET NOT NULL/g
            )
        ).toHaveLength(TENANT_TABLES.length)
        expect(
            tenantColumnsSql.match(
                /ALTER COLUMN "organization_id" DROP DEFAULT/g
            )
        ).toHaveLength(TENANT_TABLES.length)
        expect(
            tenantColumnsSql.match(/ON DELETE RESTRICT/g)
        ).toHaveLength(TENANT_TABLES.length)
    })
})

describe('0121 tenant constraints migration', () => {
    it('backfills existing users with the superAdmin/admin role mapping', () => {
        const sql = flat(tenantConstraintsSql)

        expect(sql).toContain(
            'WHEN u."role" = \'superAdmin\' THEN \'owner\' WHEN u."role" = \'admin\' THEN \'admin\' ELSE \'member\''
        )
        expect(sql).toContain('WHERE NOT EXISTS')
        expect(sql).toContain(
            'INSERT INTO "organization_member" ( "id", "organization_id", "user_id", "role", "invited_by", "joined_at", "created_at", "updated_at" )'
        )
    })

    it('adds the nullable apikey tenant column and derives it from the project', () => {
        const sql = flat(tenantConstraintsSql)

        expect(sql).toContain(
            'ALTER TABLE "apikey" ADD COLUMN IF NOT EXISTS "organization_id" text'
        )
        expect(sql).toContain(
            'UPDATE "apikey" k SET "organization_id" = p."organization_id" FROM "projects" p WHERE k."scope_project_id" = p."id"'
        )
        expect(sql).toContain('apikey_organization_id_organization_id_fk')
    })

    it('defines propagation triggers for the four child tables', () => {
        expect(
            tenantConstraintsSql.match(/CREATE TRIGGER /g)
        ).toHaveLength(CHILD_TABLES.length)

        for (const table of CHILD_TABLES) {
            expect(tenantConstraintsSql).toMatch(
                new RegExp(
                    `CREATE TRIGGER [a-z_]+\\s+BEFORE INSERT OR UPDATE ON "${table}"`
                )
            )
        }
    })

    it('refuses a cross-tenant move instead of silently re-homing a row', () => {
        expect(
            tenantConstraintsSql.match(/RAISE EXCEPTION/g)
        ).toHaveLength(CHILD_TABLES.length)
        expect(flat(tenantConstraintsSql)).toContain(
            'cross-tenant move refused'
        )
    })

    it('re-asserts NOT NULL on the eight tenant tables behind an information_schema guard', () => {
        expect(tenantConstraintsSql).toContain('information_schema.columns')
        expect(tenantConstraintsSql).toContain(
            'ALTER COLUMN "organization_id" SET NOT NULL'
        )

        const arrayMatch = /FOREACH target_table IN ARRAY ARRAY\[([\s\S]*?)\]/.exec(
            tenantConstraintsSql
        )
        expect(arrayMatch).not.toBeNull()
        const guardedTables = [
            ...arrayMatch![1]!.matchAll(/'([a-z_]+)'/g),
        ].map((match) => match[1]!)

        expect([...guardedTables].sort()).toEqual(
            [...TENANT_TABLES].sort()
        )
    })
})

describe('B01 tenancy Drizzle declarations', () => {
    it('exports singular table names that the boundary lint can map', () => {
        expect(getTableConfig(organization).name).toBe('organization')
        expect(getTableConfig(organizationMember).name).toBe(
            'organization_member'
        )
        expect(getTableConfig(organizationInvitation).name).toBe(
            'organization_invitation'
        )
        expect(getTableConfig(organizationRoleBinding).name).toBe(
            'organization_role_binding'
        )
    })

    it('declares the organization identity and default-tenant indexes', () => {
        const indexes = getTableConfig(organization).indexes.map((index) => ({
            name: index.config.name,
            unique: index.config.unique,
            columns: index.config.columns.map(
                (column) => (column as { name?: string }).name
            ),
        }))

        expect(indexes).toContainEqual({
            name: 'organization_slug_uidx',
            unique: true,
            columns: ['slug'],
        })
        expect(indexes).toContainEqual({
            name: 'organization_default_uidx',
            unique: true,
            columns: ['is_default'],
        })
    })

    it('declares the membership unique index and tenant columns', () => {
        const memberIndexes = getTableConfig(organizationMember).indexes
        const memberUnique = memberIndexes.find(
            (index) => index.config.name === 'organization_member_org_user_uidx'
        )

        expect(memberUnique?.config.unique).toBe(true)
        expect(
            memberUnique?.config.columns.map(
                (column) => (column as { name?: string }).name
            )
        ).toEqual(['organization_id', 'user_id'])

        expect(
            getTableConfig(organizationMember).columns.map(
                (column) => column.name
            )
        ).toEqual(
            expect.arrayContaining([
                'organization_id',
                'user_id',
                'role',
                'invited_by',
            ])
        )
    })

    it('declares organization_id NOT NULL with no default on the eight tenant tables', () => {
        for (const table of [
            projects,
            groups,
            services,
            environments,
            deployments,
            variableGroups,
            environmentVariables,
            apiKeys,
        ]) {
            const column = organizationColumn(table)
            expect(
                column,
                `${getTableConfig(table).name} lacks organization_id`
            ).toBeDefined()
            expect(column!.notNull).toBe(true)
            expect(column!.hasDefault).toBe(false)
        }
    })

    it('keeps the Better Auth-owned apikey tenant column nullable', () => {
        const column = getTableConfig(apikey).columns.find(
            (candidate) => candidate.name === 'organization_id'
        )

        expect(column).toBeDefined()
        expect(column!.notNull).toBe(false)
        expect(column!.hasDefault).toBe(false)
        expect(getTableConfig(session).columns.map((c) => c.name)).toContain(
            'active_organization_id'
        )
    })
})
