import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from './auth'

/**
 * Enterprise SSO/OIDC providers (`SEC-080`).
 *
 * A provider is configuration, not code: an operator adds an IdP in Settings → Authentication and the auth runtime
 * registers it as a Better Auth social provider on the next boot. The client secret is stored SEALED (AES-256-GCM with a
 * key derived from the node's platform secret) because the auth factory needs it back in plaintext, and it must never be
 * returned by a read.
 *
 * `provider_id` is the stable slug that `signIn.social` targets and that the IdP's redirect URI names
 * (`<api>/api/auth/callback/<provider_id>`). It is immutable after creation: changing it would orphan every account
 * already linked through it.
 */
export const ssoProviders = pgTable(
    'sso_providers',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        providerId: text('provider_id').notNull(),
        name: text('name').notNull(),
        /** `oidc` (discovery document) or `oauth2` (manual endpoints). */
        kind: text('kind').$type<'oidc' | 'oauth2'>().notNull().default('oidc'),
        discoveryUrl: text('discovery_url'),
        authorizationUrl: text('authorization_url'),
        tokenUrl: text('token_url'),
        userInfoUrl: text('user_info_url'),
        clientId: text('client_id').notNull(),
        /** `v1.<iv>.<tag>.<ciphertext>`; never the plaintext, never returned by a read. */
        clientSecretSealed: text('client_secret_sealed').notNull(),
        scopes: jsonb('scopes')
            .$type<readonly string[]>()
            .notNull()
            .default(['openid', 'email', 'profile']),
        /** Domains this provider authenticates; empty means the catch-all provider. */
        emailDomains: jsonb('email_domains')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        /** The claim carrying group/role memberships, e.g. `groups`, `roles`, `cognito:groups`. */
        groupClaim: text('group_claim').notNull().default('groups'),
        /** `[{ value, role }]`, first match wins. */
        roleMappings: jsonb('role_mappings')
            .$type<
                readonly { readonly value: string; readonly role: string }[]
            >()
            .notNull()
            .default([]),
        /** The role a JIT account gets when no mapping matches; null means the schema default (`user`). */
        defaultRole: text('default_role'),
        /** Create an account on first sign-in; false refuses an unknown email. */
        jitProvisioning: boolean('jit_provisioning').notNull().default(true),
        enabled: boolean('enabled').notNull().default(true),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('sso_providers_provider_id_idx').on(table.providerId),
        index('sso_providers_enabled_idx').on(table.enabled),
    ]
)

/** A provider as the admin surface reads it: no secret, no discovery internals beyond what the form needs. */
export type SsoProviderRow = typeof ssoProviders.$inferSelect
