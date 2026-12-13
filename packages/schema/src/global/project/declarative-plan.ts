import {
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

import { projects } from './deployment'

/**
 * One planned or applied `deployer.yaml` run.
 *
 * ── WHAT THIS ROW IS ───────────────────────────────────────────────────────
 * The durable history behind the declarative surface. A `plan` row records the
 * diff the server computed and the hash the caller would approve; an `apply`
 * row records what actually ran, including the `expected_plan_hash` it was
 * checked against. `refused` is a typed stale-plan refusal (not a failure), so
 * the history can show "the file moved between plan and apply" without a second
 * ledger.
 *
 * ── SECRETS ────────────────────────────────────────────────────────────────
 * `secret_references` stores only `{ name, ref, hash, present }` — the row
 * points at a sealed `environment_variables` value. No value (plaintext or
 * ciphertext) is ever copied into this table.
 *
 * ── OWNERSHIP ──────────────────────────────────────────────────────────────
 * svc-project writes it; the BFF reads it for the history screen. It carries no
 * `organization_id`: the tenant boundary is the project FK.
 */
export const declarativePlans = pgTable(
    'declarative_plans',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        /** The operator who ran it; null for a system actor (webhook/CLI token). */
        actorId: text('actor_id').references(() => user.id, {
            onDelete: 'set null',
        }),
        operation: text('operation').$type<'plan' | 'apply'>().notNull(),
        status: text('status')
            .$type<'planned' | 'running' | 'applied' | 'refused' | 'failed'>()
            .notNull(),
        /** Hash of the normalized desired document. */
        manifestHash: text('manifest_hash').notNull(),
        /** Hash of the diff the caller approved. */
        planHash: text('plan_hash').notNull(),
        /** The hash an apply checked before writing; null for a plan row. */
        expectedPlanHash: text('expected_plan_hash'),
        /** `{ create, update, unchanged, remove, manual, errors }`. */
        summary: jsonb('summary').$type<Record<string, number>>().notNull(),
        /** The manifest changes, field names (and redacted values) only. */
        changes: jsonb('changes')
            .$type<Record<string, unknown>[]>()
            .default([])
            .notNull(),
        /** Typed diagnostics, so the screen can render them without re-parsing. */
        diagnostics: jsonb('diagnostics')
            .$type<Record<string, unknown>[]>()
            .default([])
            .notNull(),
        /**
         * `{ name, ref, hash, present }` per referenced secret. `hash` is the
         * SHA-256 of the value at plan time — enough to notice rotation, never
         * enough to recover the value.
         */
        secretReferences: jsonb('secret_references')
            .$type<Record<string, unknown>[]>()
            .default([])
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('declarative_plans_project_created_idx').on(
            table.projectId,
            table.createdAt
        ),
        index('declarative_plans_plan_hash_idx').on(table.planHash),
    ]
)
