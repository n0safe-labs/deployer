import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'
import z from 'zod/v4'

/**
 * App instances — registered deployer web app installations (api-centric
 * deployment architecture). Each instance proves its identity with an opaque
 * token; only the SHA-256 hash is persisted. The token is issued TO THE WEB
 * APP ITSELF — it never carries user claims.
 */

export const APP_INSTANCE_TOKEN_KIND = 'app_instance' as const
export const APP_INSTANCE_HEARTBEAT_SCOPE = 'app-instance:heartbeat' as const

export const appInstanceTokenClaimsSchema = z.object({
    kind: z.literal(APP_INSTANCE_TOKEN_KIND),
    scopes: z.array(z.string().min(1).max(128)).min(1).max(32),
})
export type AppInstanceTokenClaims = z.infer<
    typeof appInstanceTokenClaimsSchema
>

export const DEFAULT_APP_INSTANCE_TOKEN_CLAIMS: AppInstanceTokenClaims = {
    kind: APP_INSTANCE_TOKEN_KIND,
    scopes: [APP_INSTANCE_HEARTBEAT_SCOPE],
}

export const appInstances = pgTable(
    'app_instances',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        label: text('label').notNull(),
        /** "managed" = spawned by this API, "external" = consumer-hosted. */
        kind: text('kind', { enum: ['managed', 'external'] })
            .notNull()
            .default('external'),
        tokenHash: text('token_hash').notNull().unique(),
        status: text('status', { enum: ['active', 'stale', 'revoked'] })
            .notNull()
            .default('active'),
        createdByUserId: text('created_by_user_id'),
        lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        tokenGeneration: integer('token_generation').default(1).notNull(),
        claims: jsonb('claims')
            .$type<AppInstanceTokenClaims>()
            .default(DEFAULT_APP_INSTANCE_TOKEN_CLAIMS)
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('app_instances_status_idx').on(table.status),
        index('app_instances_expires_at_idx').on(table.expiresAt),
        check(
            'app_instances_token_generation_check',
            sql`${table.tokenGeneration} >= 1`
        ),
        check(
            'app_instances_claims_check',
            sql`jsonb_typeof(${table.claims}) = 'object' AND ${table.claims}->>'kind' = 'app_instance' AND jsonb_typeof(${table.claims}->'scopes') = 'array'`
        ),
    ]
)
// ─── Zod schemas (SSOT for the entity shape) ────────────────────────────────

export const appInstanceKindSchema = z.enum(['managed', 'external'])
export const appInstanceStatusSchema = z.enum(['active', 'stale', 'revoked'])

export const appInstanceEntitySchema = z.object({
    id: z.uuid(),
    label: z.string().min(1),
    kind: appInstanceKindSchema,
    status: appInstanceStatusSchema,
    createdByUserId: z.string().nullable(),
    lastSeenAt: z.date(),
    expiresAt: z.date(),
    revokedAt: z.date().nullable(),
    tokenGeneration: z.number().int().positive(),
    claims: appInstanceTokenClaimsSchema,
    createdAt: z.date(),
    updatedAt: z.date(),
})

export type AppInstanceEntity = z.infer<typeof appInstanceEntitySchema>
