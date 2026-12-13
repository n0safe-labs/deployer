import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * Runtime state of a DNS provider app, refreshed live at runtime (never
 * authoritative — the DB copy is only the last-known cache used to paint the
 * UI before a live re-check lands).
 */
export type DnsProviderRuntimeState = {
    status: 'ok' | 'error' | 'unknown'
    checkedAt: string | null
    /** Cloudflare account id resolved from the token at runtime. */
    accountId: string | null
    tokenValid: boolean | null
    /** Live message when the last check failed (network / auth / rate-limit). */
    error: string | null
}

/**
 * Feature flags a DNS provider app exposes. Other modules gate their UI and
 * behavior on these: a feature only "exists" when at least one provider app
 * has it enabled AND its runtime state is healthy.
 */
export type DnsProviderFeatures = {
    /** Manage DNS zones/records through this provider. */
    dnsManagement: boolean
    /** Host Cloudflare Tunnels for node network configs. */
    tunnelManagement: boolean
}

/**
 * Non-secret provider config. Cloudflare stores the resolved `accountId`; Route 53 stores
 * the API region/endpoint and, when an operator pins it, a hosted zone id. The union is
 * deliberately flat and optional: a row written before a provider existed must still parse.
 */
export type DnsProviderConfig = {
    accountId?: string | null
    /** Route 53 signing region (defaults to us-east-1; the API is global). */
    region?: string | null
    /** Route 53 endpoint override, for tests or an AWS-compatible gateway. */
    endpoint?: string | null
    /** Optional default hosted zone id for a Route 53 account. */
    hostedZoneId?: string | null
}

/**
 * Encrypted credentials, by provider type:
 *   cloudflare  { apiToken, accountEmail? }
 *   route53     { accessKeyId, secretAccessKey, sessionToken? }
 */
export type DnsProviderCredentials = {
    apiToken?: string
    accountEmail?: string
    accessKeyId?: string
    secretAccessKey?: string
    sessionToken?: string | null
}

/**
 * First-class DNS provider storage — replaces the historical abuse of the
 * `github_apps` table. One row per provider "app" (e.g. a Cloudflare account
 * connection).
 */
export const dnsProviders = pgTable(
    'dns_providers',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Lowercase provider type key used for dispatch: "cloudflare", "route53", ... */
        providerType: text('provider_type').notNull(),
        name: text('name').notNull(),
        isActive: boolean('is_active').notNull().default(true),
        /** Encrypted JSON credentials: { apiToken?, accessKeyId?, secretAccessKey?, sessionToken? }. */
        credentials: encryptedText('credentials').notNull(),
        /** Provider-specific non-secret config (account id, region, endpoint, zone). */
        config: jsonb('config')
            .$type<DnsProviderConfig>()
            .notNull()
            .$defaultFn(() => ({ accountId: null })),
        /** Feature flags enabled for this app. */
        features: jsonb('features')
            .$type<DnsProviderFeatures>()
            .notNull()
            .$defaultFn(() => ({
                dnsManagement: true,
                tunnelManagement: false,
            })),
        /** Last-known runtime state (cache only — re-checked live). */
        state: jsonb('state')
            .$type<DnsProviderRuntimeState | null>()
            .$defaultFn(() => null),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [index('dns_providers_type_idx').on(table.providerType)]
)
