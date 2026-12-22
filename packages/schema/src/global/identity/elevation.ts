import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { accessRequests } from './approval'
import { authzGrants, authzRoles } from './authz'
import { organization } from './organization'

/**
 * I04 F2 — JIT access elevation / break-glass requests.
 *
 * One row per time-boxed request for permissions or a role at one scope. The
 * row is the durable lifecycle (`pending|active|revoked|expired|denied`); the
 * effective authority is a live `authz_grants` row with `source='elevation'`
 * inserted on activation and revoked on revoke/expiry. Keeping the request
 * separate from the grant lets an expired/denied attempt remain as evidence
 * without continuing to authorize anything.
 *
 * `action_hash` binds the approval request to the exact `(actionType, id,
 * resourceHash)` and `resource_hash` hashes the scope/org/permissions/role.
 * Identity is the only writer.
 */
export const accessElevations = pgTable(
    'access_elevations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Active tenant the elevation is scoped to; never caller-supplied. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        requesterId: text('requester_id').notNull(),
        /** Concrete approval action type: `access.elevation.grant` or `access.break_glass`. */
        actionType: text('action_type').notNull(),
        /** Direct permission set; empty when a `role_id` is elevated. */
        permissions: jsonb('permissions')
            .$type<string[]>()
            .notNull()
            .default([]),
        /** Elevated role; mutually exclusive with `permissions` at the service boundary. */
        roleId: uuid('role_id').references(() => authzRoles.id, {
            onDelete: 'restrict',
        }),
        scopeType: text('scope_type')
            .$type<
                | 'platform'
                | 'project'
                | 'group'
                | 'environment'
                | 'service'
                | 'node'
                | 'node_selector'
            >()
            .notNull(),
        scopeId: text('scope_id'),
        reason: text('reason').notNull(),
        breakGlass: boolean('break_glass').notNull().default(false),
        status: text('status')
            .$type<'pending' | 'active' | 'revoked' | 'expired' | 'denied'>()
            .notNull()
            .default('pending'),
        approvalRequestId: uuid('approval_request_id').references(
            () => accessRequests.id,
            { onDelete: 'set null' }
        ),
        grantId: uuid('grant_id').references(() => authzGrants.id, {
            onDelete: 'set null',
        }),
        stepUpProofId: uuid('step_up_proof_id'),
        actionHash: text('action_hash').notNull(),
        resourceHash: text('resource_hash').notNull(),
        ttlSec: integer('ttl_sec').notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        activatedAt: timestamp('activated_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        revokedBy: text('revoked_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('access_elevations_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        index('access_elevations_requester_idx').on(table.requesterId),
        check(
            'access_elevations_status_check',
            sql`${table.status} in ('pending', 'active', 'revoked', 'expired', 'denied')`
        ),
        check(
            'access_elevations_scope_type_check',
            sql`${table.scopeType} in ('platform', 'project', 'group', 'environment', 'service', 'node', 'node_selector')`
        ),
        check(
            'access_elevations_ttl_check',
            sql`${table.ttlSec} between 60 and 3600`
        ),
        check(
            'access_elevations_break_glass_ttl_check',
            sql`${table.breakGlass} = false or ${table.ttlSec} <= 1800`
        ),
    ]
)

export type AccessElevationRow = typeof accessElevations.$inferSelect
export type AccessElevationInsert = typeof accessElevations.$inferInsert
