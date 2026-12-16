import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    previewAccessStates,
    previewProtectionBindings,
    previewSecretBindings,
} from './preview-environment'

/** 0308: migration SQL and Drizzle definitions must agree. */
const migration = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR).find(
    (candidate) =>
        candidate.name === '20261216010800_0308_preview_protection_bindings'
)
const rawSql =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = rawSql.replace(/\s+/g, ' ').trim()

const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).columns.map((column) => ({
        name: column.name,
        notNull: column.notNull,
    }))

const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).checks.map((entry) => ({
        name: entry.name,
        value: entry.value,
    }))

const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
    }))

describe('0308 preview protection bindings migration', () => {
    it('ships one idempotent migration in slot 0308', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe(
            '20261216010800_0308_preview_protection_bindings'
        )
        expect(rawSql).toContain('--> statement-breakpoint')
        expect(rawSql).toContain('ADD COLUMN IF NOT EXISTS')
        expect(rawSql).toContain('CREATE TABLE IF NOT EXISTS')
        expect(rawSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
    })

    it('adds protection refs to preview_access_states and inheritance/classification to preview_secret_bindings', () => {
        expect(flat).toContain(
            'ALTER TABLE "preview_access_states" ADD COLUMN IF NOT EXISTS "auth_provider_ref" text'
        )
        expect(flat).toContain(
            'ALTER TABLE "preview_access_states" ADD COLUMN IF NOT EXISTS "middleware_ref" text'
        )
        expect(flat).toContain(
            'ALTER TABLE "preview_access_states" ADD COLUMN IF NOT EXISTS "router_ref" text'
        )
        expect(flat).toContain(
            `ALTER TABLE "preview_secret_bindings" ADD COLUMN IF NOT EXISTS "classification" text DEFAULT 'secret' NOT NULL`
        )
        expect(flat).toContain(
            `ALTER TABLE "preview_secret_bindings" ADD COLUMN IF NOT EXISTS "inherit_from_baseline" boolean DEFAULT false NOT NULL`
        )
        expect(flat).toContain(
            `CONSTRAINT "preview_secret_bindings_classification_check" CHECK ("classification" IN ('secret', 'non-secret', 'sealed'))`
        )
    })

    it('creates preview_protection_bindings with FKs, checks and indexes', () => {
        expect(flat).toContain('"preview_protection_bindings"')
        expect(flat).toContain(
            `CONSTRAINT "preview_protection_bindings_mode_check" CHECK ("mode" IN ('sign-in', 'token'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "preview_protection_bindings_token_status_check" CHECK ("token_status" IN ('active', 'revoked'))`
        )
        expect(flat).toContain(
            '"preview_protection_bindings_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE'
        )
        expect(flat).toContain(
            '"preview_protection_bindings_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE'
        )
        expect(flat).toContain(
            '"preview_protection_bindings_middleware_definition_id_fk" FOREIGN KEY ("middleware_definition_id") REFERENCES "middleware_definitions"("id") ON DELETE SET NULL'
        )
        expect(flat).toContain(
            'CREATE UNIQUE INDEX IF NOT EXISTS "preview_protection_bindings_service_mode_uidx" ON "preview_protection_bindings" ("service_id", "mode")'
        )
        expect(flat).toContain(
            'CREATE INDEX IF NOT EXISTS "preview_protection_bindings_project_service_idx" ON "preview_protection_bindings" ("project_id", "service_id")'
        )
    })

    it('declares the matching Drizzle columns, checks and indexes', () => {
        expect(columnsOf(previewAccessStates)).toContainEqual({
            name: 'auth_provider_ref',
            notNull: false,
        })
        expect(columnsOf(previewAccessStates)).toContainEqual({
            name: 'middleware_ref',
            notNull: false,
        })
        expect(columnsOf(previewAccessStates)).toContainEqual({
            name: 'router_ref',
            notNull: false,
        })
        expect(columnsOf(previewSecretBindings)).toContainEqual({
            name: 'classification',
            notNull: true,
        })
        expect(columnsOf(previewSecretBindings)).toContainEqual({
            name: 'inherit_from_baseline',
            notNull: true,
        })
        expect(checksOf(previewSecretBindings).map((c) => c.name)).toContain(
            'preview_secret_bindings_classification_check'
        )
        const bindingColumns = columnsOf(previewProtectionBindings)
        for (const name of [
            'service_id',
            'project_id',
            'mode',
            'auth_provider_ref',
            'middleware_definition_id',
            'middleware_name',
            'router_name',
            'token_hash',
            'token_status',
            'enabled',
        ]) {
            expect(bindingColumns.some((column) => column.name === name)).toBe(
                true
            )
        }
        const checkNames = checksOf(previewProtectionBindings).map(
            (entry) => entry.name
        )
        expect(checkNames).toContain('preview_protection_bindings_mode_check')
        expect(checkNames).toContain(
            'preview_protection_bindings_token_status_check'
        )
        expect(indexesOf(previewProtectionBindings)).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'preview_protection_bindings_service_mode_uidx',
                    unique: true,
                }),
                expect.objectContaining({
                    name: 'preview_protection_bindings_project_service_idx',
                    unique: false,
                }),
            ])
        )
    })
})
