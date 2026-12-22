import {
    pgTable,
    text,
    timestamp,
    boolean,
    integer,
    jsonb,
    index,
    uniqueIndex,
} from 'drizzle-orm/pg-core'

/**
 * ── WHY THE PLUGIN TABLES LIVE HERE, NOT IN A GENERATED FILE ─────────────────
 * Better Auth validates its plugin list against the Drizzle schema AT BOOT and
 * refuses to start on a mismatch:
 *
 *   BetterAuthError: Drizzle schema mismatch
 *     Missing tables   apikey, passkey, twoFactor, deviceCode
 *     Missing columns  user.twoFactorEnabled
 *
 * The `auth:generate` script used to write to `apps/api/src/config/drizzle/
 * global/schema/auth.ts`, but `drizzle.config.ts` reads its schema from HERE
 * (`@deployer/schema`), and `src/auth.ts` imports it from HERE too. So the
 * generated file was read by nobody: the tables existed on disk, never entered
 * the migration graph, and `db:generate` correctly reported "no schema changes".
 * The generator then failed its own consistency check and could not be re-run.
 *
 * Keeping these definitions hand-maintained in the schema the migrator actually
 * reads is what closes that loop. `db:generate` now emits the DDL.
 */
export const user = pgTable('user', {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at')
        .$onUpdate(() => new Date())
        .notNull(),
    role: text('role').default('user').notNull(),
    banned: boolean('banned').default(false),
    banReason: text('ban_reason'),
    banExpires: timestamp('ban_expires'),
    // Added by the `twoFactor` plugin. Better Auth reports this as a missing
    // COLUMN (not a missing table), so it must be declared on `user` directly.
    twoFactorEnabled: boolean('two_factor_enabled').default(false),
})

export const session = pgTable(
    'session',
    {
        id: text('id').primaryKey(),
        expiresAt: timestamp('expires_at').notNull(),
        token: text('token').notNull().unique(),
        createdAt: timestamp('created_at').notNull(),
        updatedAt: timestamp('updated_at')
            .$onUpdate(() => new Date())
            .notNull(),
        ipAddress: text('ip_address'),
        userAgent: text('user_agent'),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        impersonatedBy: text('impersonated_by'),
        impersonationWrites: boolean('impersonation_writes').default(false),
        /**
         * The tenant a session acts in (`B01`). A session is scoped to one
         * organization; switching tenants updates this column. Deliberately a
         * plain nullable column with NO Drizzle reference: `organization.ts`
         * imports `user` from this file, and a reference back would create an
         * import cycle. The SQL migration carries the guarded FK instead.
         */
        activeOrganizationId: text('active_organization_id'),
    },
    (table) => [index('session_userId_idx').on(table.userId)]
)

export const account = pgTable(
    'account',
    {
        id: text('id').primaryKey(),
        accountId: text('account_id').notNull(),
        providerId: text('provider_id').notNull(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        accessToken: text('access_token'),
        refreshToken: text('refresh_token'),
        idToken: text('id_token'),
        accessTokenExpiresAt: timestamp('access_token_expires_at'),
        refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
        scope: text('scope'),
        password: text('password'),
        createdAt: timestamp('created_at').notNull(),
        updatedAt: timestamp('updated_at')
            .$onUpdate(() => new Date())
            .notNull(),
    },
    (table) => [index('account_userId_idx').on(table.userId)]
)

export const verification = pgTable(
    'verification',
    {
        id: text('id').primaryKey(),
        identifier: text('identifier').notNull(),
        value: text('value').notNull(),
        expiresAt: timestamp('expires_at').notNull(),
        createdAt: timestamp('created_at').notNull(),
        updatedAt: timestamp('updated_at')
            .$onUpdate(() => new Date())
            .notNull(),
    },
    (table) => [index('verification_identifier_idx').on(table.identifier)]
)

export const platformInvite = pgTable('platform_invite', {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    email: text('email').notNull(),
    role: text('role').notNull(),
    createdAt: timestamp('created_at').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    invitedUserId: text('invited_user_id')
        .notNull()
        .references(() => user.id, { onDelete: 'cascade' }),
})

export const userVapidKeys = pgTable('user_vapid_keys', {
    id: text('id').primaryKey(),
    userId: text('user_id')
        .notNull()
        .unique()
        .references(() => user.id, { onDelete: 'cascade' }),
    publicKey: text('public_key').notNull(),
    privateKey: text('private_key').notNull(),
    subject: text('subject'),
    createdAt: timestamp('created_at').notNull(),
})

export const pushSubscription = pgTable('push_subscription', {
    id: text('id').primaryKey(),
    userId: text('user_id')
        .notNull()
        .references(() => user.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    deviceName: text('device_name'),
    userAgent: text('user_agent'),
    isActive: boolean('is_active').notNull(),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
    lastUsedAt: timestamp('last_used_at'),
})

// ─── Better Auth plugin tables ────────────────────────────────────────────────
// One per enabled server plugin: `@better-auth/api-key`, `@better-auth/passkey`,
// the `twoFactor` plugin and the `deviceAuthorization` plugin. Shapes follow
// what Better Auth's own adapter expects — the field names are its contract, so
// they are not ours to rename.

export const apikey = pgTable(
    'apikey',
    {
        id: text('id').primaryKey(),
        configId: text('config_id').default('default').notNull(),
        name: text('name'),
        start: text('start'),
        referenceId: text('reference_id').notNull(),
        prefix: text('prefix'),
        key: text('key').notNull(),
        refillInterval: integer('refill_interval'),
        refillAmount: integer('refill_amount'),
        lastRefillAt: timestamp('last_refill_at'),
        enabled: boolean('enabled').default(true),
        rateLimitEnabled: boolean('rate_limit_enabled').default(true),
        rateLimitTimeWindow: integer('rate_limit_time_window').default(3600000),
        rateLimitMax: integer('rate_limit_max').default(1000),
        requestCount: integer('request_count').default(0),
        remaining: integer('remaining'),
        lastRequest: timestamp('last_request'),
        expiresAt: timestamp('expires_at'),
        createdAt: timestamp('created_at').notNull(),
        updatedAt: timestamp('updated_at').notNull(),
        permissions: text('permissions'),
        metadata: text('metadata'),
        /**
         * Credential SCOPE (`AUTH-021`): a key minted for one project or
         * environment is labelled with it so the key list can be read per
         * scope and the dashboard can show "this CI key is for web/prod".
         * `platform` is the whole account. The column is deliberately text,
         * not an FK: an `apikey` row must survive the project it names (an
         * audit trail is more useful than a cascaded deletion), and Better
         * Auth's own manager writes the row before our annotation lands.
         */
        scopeType: text('scope_type').default('platform').notNull(),
        scopeId: text('scope_id'),
        /** The project an environment-scoped key belongs to (the environment id is `scopeId`). */
        scopeProjectId: text('scope_project_id'),
        /**
         * Tenant boundary (`B01`). Nullable because Better Auth writes this row
         * itself (plugins create keys outside our writer) and a platform-scoped
         * key has no project to derive it from. SQL carries the guarded FK.
         */
        organizationId: text('organization_id'),
        /** Rotation lineage: the old key names its successor and vice versa. */
        rotatedFromId: text('rotated_from_id'),
        rotatedToId: text('rotated_to_id'),
        /**
         * When the dual-key overlap ends. The old key's `expiresAt` is capped to
         * this instant at rotation, which is what ENFORCES the overlap: Better
         * Auth refuses an expired key, so no extra auth hook is needed.
         */
        rotationEndsAt: timestamp('rotation_ends_at'),
        /** Soft revocation. The row stays for the audit trail; auth is refused by `enabled` + expiry. */
        revokedAt: timestamp('revoked_at'),
        /** CIDR allowlist (`H06`); empty array means no IP restriction. */
        ipAllowlist: jsonb('ip_allowlist')
            .$type<string[]>()
            .notNull()
            .default([]),
    },
    (table) => [
        index('apikey_configId_idx').on(table.configId),
        index('apikey_referenceId_idx').on(table.referenceId),
        index('apikey_key_idx').on(table.key),
        index('apikey_scope_idx').on(table.scopeType, table.scopeId),
        index('apikey_organization_id_idx').on(table.organizationId),
    ]
)

export const passkey = pgTable(
    'passkey',
    {
        id: text('id').primaryKey(),
        name: text('name'),
        publicKey: text('public_key').notNull(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        credentialID: text('credential_id').notNull(),
        counter: integer('counter').notNull(),
        deviceType: text('device_type').notNull(),
        backedUp: boolean('backed_up').notNull(),
        transports: text('transports'),
        createdAt: timestamp('created_at'),
        aaguid: text('aaguid'),
    },
    (table) => [
        index('passkey_userId_idx').on(table.userId),
        index('passkey_credentialID_idx').on(table.credentialID),
    ]
)

export const twoFactor = pgTable(
    'two_factor',
    {
        id: text('id').primaryKey(),
        secret: text('secret').notNull(),
        backupCodes: text('backup_codes').notNull(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        verified: boolean('verified').default(true),
        failedVerificationCount: integer('failed_verification_count').default(
            0
        ),
        lockedUntil: timestamp('locked_until'),
    },
    (table) => [
        index('twoFactor_secret_idx').on(table.secret),
        index('twoFactor_userId_idx').on(table.userId),
    ]
)

export const deviceCode = pgTable(
    'device_code',
    {
        id: text('id').primaryKey(),
        deviceCode: text('device_code').notNull(),
        userCode: text('user_code').notNull(),
        userId: text('user_id'),
        expiresAt: timestamp('expires_at').notNull(),
        status: text('status').notNull(),
        lastPolledAt: timestamp('last_polled_at'),
        pollingInterval: integer('polling_interval'),
        clientId: text('client_id'),
        scope: text('scope'),
    },
    (table) => [
        uniqueIndex('deviceCode_deviceCode_uidx').on(table.deviceCode),
        uniqueIndex('deviceCode_userCode_uidx').on(table.userCode),
    ]
)

export * from './service-account'
