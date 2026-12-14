import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

import { projectRoleEnum, projects } from './deployment'

/**
 * COPY-LINK PROJECT INVITATIONS (E02, migration 0212).
 *
 * An invitation is minted by a project member and delivered as a link: the
 * raw token crosses the wire exactly once (in
 * `projectInvitationIssuedSchema.acceptPath`) and only its hash is stored
 * here, so a leaked row is not a leaked credential. Accepting the link
 * creates the `project_collaborators` row; this table is the pending offer,
 * not the membership.
 *
 * Ownership is never invited: the `role <> 'owner'` check below mirrors
 * `projectAssignableRoleSchema` in contracts-entities — `owner` is a fact
 * about the project row and moves only through a transfer offer.
 *
 * The partial unique index allows at most one PENDING invitation per
 * (project, email): re-inviting the same address while one is live is a
 * conflict for the service to surface, not a second live link. Accepted or
 * revoked rows leave the index, so the history of past invitations to the
 * same address is kept.
 *
 * Plain `timestamp` (no time zone) with a JS default on `created_at`, like
 * the neighbouring project tables (`projects`, `watch_subscriptions`).
 */
export const projectInvitations = pgTable(
    'project_invitation',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        email: text('email').notNull(),
        role: projectRoleEnum('role').notNull(),
        permissions: jsonb('permissions').$type<{
            canDeploy?: boolean
            canManageServices?: boolean
            canManageCollaborators?: boolean
            canViewLogs?: boolean
            canDeleteDeployments?: boolean
        }>(),
        /** SHA-256 (hex) of the raw invitation token; the token itself is never stored. */
        tokenHash: text('token_hash').notNull().unique(),
        invitedBy: text('invited_by')
            .notNull()
            .references(() => user.id, { onDelete: 'restrict' }),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        expiresAt: timestamp('expires_at').notNull(),
        acceptedAt: timestamp('accepted_at'),
        acceptedBy: text('accepted_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        revokedAt: timestamp('revoked_at'),
        revokedBy: text('revoked_by').references(() => user.id, {
            onDelete: 'set null',
        }),
    },
    (table) => [
        // Ownership is transferred, never invited (see header).
        check(
            'project_invitation_role_not_owner_check',
            sql`${table.role} <> 'owner'`
        ),
        // Acceptance is one fact: neither half may be recorded without the other.
        check(
            'project_invitation_accepted_check',
            sql`(${table.acceptedAt} is null and ${table.acceptedBy} is null) or (${table.acceptedAt} is not null and ${table.acceptedBy} is not null)`
        ),
        check(
            'project_invitation_expires_after_created_check',
            sql`${table.expiresAt} > ${table.createdAt}`
        ),
        index('project_invitation_project_idx').on(table.projectId),
        index('project_invitation_email_idx').on(table.email),
        index('project_invitation_expires_idx').on(table.expiresAt),
        // One pending invitation per (project, email); history rows are exempt.
        uniqueIndex('project_invitation_pending_uidx')
            .on(table.projectId, table.email)
            .where(
                sql`${table.acceptedAt} is null and ${table.revokedAt} is null`
            ),
    ]
)

/** Singular alias: the table name itself is singular (`project_invitation`). */
export const projectInvitation = projectInvitations

export type ProjectInvitationRow = typeof projectInvitations.$inferSelect
export type NewProjectInvitationRow = typeof projectInvitations.$inferInsert
