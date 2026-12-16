import {
    bigint,
    boolean,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from './auth'

/** The SAML NameID format used when an operator does not choose one. */
export const DEFAULT_SAML_NAME_ID_FORMAT =
    'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress'

/**
 * Enterprise SSO/OIDC/SAML providers (`SEC-080`).
 *
 * A provider is configuration, not code: an operator adds an IdP in Settings → Authentication and the auth runtime
 * registers it as a Better Auth social provider on the next boot. The client secret and the optional SP private key are
 * stored SEALED (AES-256-GCM with a key derived from the node's platform secret) because the auth factory needs them
 * back in plaintext, and they must never be returned by a read.
 *
 * `provider_id` is the stable slug that `signIn.social` targets and that the IdP's redirect URI names
 * (`<api>/api/auth/callback/<provider_id>` for OIDC/OAuth2, `<api>/api/auth/sso/saml/<provider_id>/acs` for SAML). It is
 * immutable after creation: changing it would orphan every account already linked through it.
 */
export const ssoProviders = pgTable(
    'sso_providers',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        providerId: text('provider_id').notNull(),
        name: text('name').notNull(),
        /** `oidc` (discovery document), `oauth2` (manual endpoints) or `saml` (SAML 2.0 web SSO). */
        kind: text('kind')
            .$type<'oidc' | 'oauth2' | 'saml'>()
            .notNull()
            .default('oidc'),
        // ── OIDC / OAuth 2.0 ─────────────────────────────────────────────────
        discoveryUrl: text('discovery_url'),
        authorizationUrl: text('authorization_url'),
        tokenUrl: text('token_url'),
        userInfoUrl: text('user_info_url'),
        clientId: text('client_id'),
        /** `v1.<iv>.<tag>.<ciphertext>`; never the plaintext, never returned by a read. */
        clientSecretSealed: text('client_secret_sealed'),
        scopes: jsonb('scopes')
            .$type<readonly string[]>()
            .notNull()
            .default(['openid', 'email', 'profile']),
        // ── SAML 2.0 ─────────────────────────────────────────────────────────
        /** IdP metadata document URL; fetched through the SSRF guard and parsed at save/probe time. */
        metadataUrl: text('metadata_url'),
        idpEntityId: text('idp_entity_id'),
        idpSsoUrl: text('idp_sso_url'),
        idpSloUrl: text('idp_slo_url'),
        /** The primary IdP signing certificate, PEM encoded. */
        idpCertificatePem: text('idp_certificate_pem'),
        /** Additional IdP signing certificates, for rotation; PEM encoded. */
        idpCertificates: jsonb('idp_certificates')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        /** Optional explicit SP entity id; null uses the deterministic URN derived from provider_id. */
        spEntityId: text('sp_entity_id'),
        nameIdFormat: text('name_id_format')
            .notNull()
            .default(DEFAULT_SAML_NAME_ID_FORMAT),
        /** Local field (`email`, `name`, `groups`) → SAML attribute Name. */
        attributeMapping: jsonb('attribute_mapping')
            .$type<Readonly<Record<string, string>>>()
            .notNull()
            .default({}),
        signRequests: boolean('sign_requests').notNull().default(false),
        /** `v1.<iv>.<tag>.<ciphertext>`; optional SP private key used to sign AuthnRequests. */
        spPrivateKeySealed: text('sp_private_key_sealed'),
        wantAssertionsSigned: boolean('want_assertions_signed')
            .notNull()
            .default(true),
        wantResponseSigned: boolean('want_response_signed')
            .notNull()
            .default(false),
        // ── shared routing / role mapping ────────────────────────────────────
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

/**
 * DNS TXT proof that the platform controls an email domain used for SSO routing (`SEC-080`).
 *
 * A domain is only routable once a challenge under `_deployer-sso-verify.<domain>` resolves to the persisted token.
 * The action of recording a verification is deliberately separate from saving a provider: proving ownership is a
 * DNS-scoped step, and a verified domain can be inspected independently of which provider claims it.
 */
export const ssoDomainVerifications = pgTable(
    'sso_domain_verifications',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        domain: text('domain').notNull(),
        providerId: uuid('provider_id').references(() => ssoProviders.id, {
            onDelete: 'set null',
        }),
        verificationToken: text('verification_token').notNull(),
        recordName: text('record_name').notNull(),
        status: text('status')
            .$type<'pending' | 'verified' | 'failed'>()
            .notNull()
            .default('pending'),
        attempts: integer('attempts').notNull().default(0),
        lastError: text('last_error'),
        lastCheckedAt: timestamp('last_checked_at'),
        verifiedAt: timestamp('verified_at'),
        createdBy: text('created_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at').notNull().defaultNow(),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('sso_domain_verifications_domain_idx').on(table.domain),
        index('sso_domain_verifications_provider_idx').on(table.providerId),
        index('sso_domain_verifications_status_idx').on(table.status),
    ]
)

/**
 * Monotonic revision of the SSO provider catalogue.
 *
 * Every provider create/update/remove bumps this in the same transaction as the provider row, so a reload or restart
 * can compare what the running auth runtime loaded with what is stored without trusting wall-clock timestamps.
 */
export const ssoConfigState = pgTable('sso_config_state', {
    id: text('id').primaryKey().default('platform'),
    revision: bigint('revision', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

/**
 * What each auth runtime last loaded from the provider catalogue.
 *
 * `loadedProviderIds` lets status name a provider removed since the load, not only a changed revision. A runtime that
 * cannot be hot-swapped records `pending_restart` here instead of pretending it applied the change.
 */
export const ssoProviderRuntimeState = pgTable(
    'sso_provider_runtime_state',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runtimeId: text('runtime_id').notNull(),
        service: text('service').notNull(),
        nodeId: text('node_id'),
        loadedRevision: bigint('loaded_revision', { mode: 'number' })
            .notNull()
            .default(0),
        loadedProviderIds: jsonb('loaded_provider_ids')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        status: text('status')
            .$type<'loaded' | 'reloading' | 'failed' | 'pending_restart'>()
            .notNull()
            .default('pending_restart'),
        lastError: text('last_error'),
        loadedAt: timestamp('loaded_at'),
        updatedAt: timestamp('updated_at').notNull().defaultNow(),
    },
    (table) => [
        uniqueIndex('sso_provider_runtime_state_runtime_id_idx').on(
            table.runtimeId
        ),
        index('sso_provider_runtime_state_status_idx').on(table.status),
    ]
)

export type SsoProviderRow = typeof ssoProviders.$inferSelect
export type SsoDomainVerificationRow =
    typeof ssoDomainVerifications.$inferSelect
export type SsoConfigStateRow = typeof ssoConfigState.$inferSelect
export type SsoProviderRuntimeStateRow =
    typeof ssoProviderRuntimeState.$inferSelect
