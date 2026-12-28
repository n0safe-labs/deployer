import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

/**
 * OIDC workload identities: the federation binding between an external
 * issuer's subject and the access a workload may exchange it for
 * (migration 0175).
 *
 * Declared under `global/platform/` with this bundle's other tables, but
 * owned by identity: its workload-identity module is the sole writer of
 * registrations, exchanges bookkeeping and revocations.
 *
 * ── WHY A BINDING TABLE, NOT A NEW TOKEN TABLE ──────────────────────────────
 * A workload (a CI job, a Kubernetes service account) proves itself with a
 * short-lived OIDC token from its own issuer. Exchanging that token needs a
 * durable answer to "may THIS subject, from THIS issuer, for THIS audience,
 * act as WHAT here?" — that answer is this row. It is deliberately NOT a
 * credential store and there is no new api-token table: scoped tokens reuse
 * the live Better Auth `apikey` table (`src/global/identity/auth.ts`), which
 * already carries `scopeType`/`scopeId`/`scopeProjectId`, `permissions`,
 * `expiresAt`, rotation lineage (`rotatedFromId`/`rotatedToId`/
 * `rotationEndsAt`) and soft revocation (`enabled`/`revokedAt`). A second
 * token table would fork Better Auth's key handling into two stores to
 * revoke, rate-limit and audit — and scope nothing new. This table is who
 * may exchange; an `apikey` row is what an exchange may mint. `apikey` is
 * not altered by this bundle, in SQL or in TS, for exactly that reason.
 *
 * ── WHY THE UNIQUE KEY IS (issuer, subject, audience) ───────────────────────
 * The same subject string at two issuers is two different workloads, and
 * the same subject at one issuer minted for a different audience is a token
 * intended for somebody else. All three claims together name the workload;
 * any two would let an audience-confused token exchange against a binding
 * written for a different relying party.
 *
 * ── WHY `granted_role` IS A CEILING, ENFORCED BY THE SERVICE ───────────────
 * The column stores the role the registering operator granted. Whether that
 * grant exceeds the granter's own role (ceiling: ≤ the granting role) is a
 * decision about the granter at registration time, not a property of the
 * row, so the service enforces it and the database keeps the declared
 * ceiling plus `allowed_scopes` verbatim. Re-registering (row_version)
 * tightens or lifts the ceiling; a stale editor cannot silently widen it.
 *
 * ── WHY SOFT PROJECT / ENVIRONMENT / SERVICE REFERENCES ─────────────────────
 * The optional placement ids name project-owned rows. They are soft (no FK)
 * so registering a workload identity never depends on the project tier's
 * transaction, and deleting a project does not cascade a federation binding
 * (and its revocation history) away. `status` text + CHECK
 * (`active|disabled|revoked`) distinguishes an operator switch-off from a
 * terminal revocation, which `revoked_at` timestamps. `max_ttl_seconds` caps
 * how long an exchanged token may live; `last_exchanged_at` and
 * `expires_at` record the exchange bookkeeping an operator audits.
 * `organization_id` is plain text, no FK, per the tenant-column precedent.
 */

/** Lifecycle of a federation binding; `revoked` is terminal. */
export type OidcWorkloadIdentityStatus = 'active' | 'disabled' | 'revoked'

/**
 * One external workload's right to exchange its OIDC tokens: the declaring
 * `(issuer, subject, audience)` triple, its role ceiling and scope list,
 * and its optional soft placement in the project tree.
 */
export const oidcWorkloadIdentities = pgTable(
    'oidc_workload_identities',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. Plain text, no FK (see the WHY block). */
        organizationId: text('organization_id').notNull(),
        /** The external IdP that mints this workload's tokens. */
        issuer: text('issuer').notNull(),
        /** The workload's subject claim at that issuer. */
        subject: text('subject').notNull(),
        /** The audience the exchanged token must be minted for. */
        audience: text('audience').notNull(),
        /** Operator-facing label; empty until someone names the workload. */
        name: text('name').notNull().default(''),
        /** Soft reference to the project-owned project; deliberately no FK. */
        projectId: uuid('project_id'),
        /** Soft reference to the project-owned environment; deliberately no FK. */
        environmentId: uuid('environment_id'),
        /** Soft reference to the project-owned service; deliberately no FK. */
        serviceId: uuid('service_id'),
        /**
         * The role ceiling granted at registration. The service enforces
         * granted ≤ granting role; the database stores the declaration.
         */
        grantedRole: text('granted_role').notNull(),
        /** Permission/scope strings an exchange may mint for this workload. */
        allowedScopes: jsonb('allowed_scopes')
            .$type<string[]>()
            .notNull()
            .default([]),
        status: text('status')
            .$type<OidcWorkloadIdentityStatus>()
            .notNull()
            .default('active'),
        /** Cap on an exchanged token's lifetime; null = service default. */
        maxTtlSeconds: integer('max_ttl_seconds'),
        lastExchangedAt: timestamp('last_exchanged_at', {
            withTimezone: true,
        }),
        /** When this registration itself expires; null = no expiry. */
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('oidc_workload_identities_issuer_subject_audience_uidx').on(
            table.issuer,
            table.subject,
            table.audience
        ),
        index('oidc_workload_identities_org_idx').on(table.organizationId),
        index('oidc_workload_identities_project_idx').on(table.projectId),
        check(
            'oidc_workload_identities_status_check',
            sql`${table.status} IN ('active', 'disabled', 'revoked')`
        ),
        check(
            'oidc_workload_identities_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export type OidcWorkloadIdentityRow = typeof oidcWorkloadIdentities.$inferSelect
export type OidcWorkloadIdentityInsert =
    typeof oidcWorkloadIdentities.$inferInsert
