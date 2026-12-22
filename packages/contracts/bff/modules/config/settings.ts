import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { nodeScopeUnsupportedError } from '@deployer/fleet-contracts'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Settings — screen-shaped procedures for the dashboard's Settings section
 * (everything under `/settings` except `/settings/integrations`).
 *
 * ── WHAT THE THREE SCREENS READ ─────────────────────────────────────────────
 * Account   identity's own-record export (profile) and the session's step-up state
 * Node      fleet's managed web app, its mesh membership (the node's agent), its app
 *           instances (the platform) and the node's persisted configuration
 * Secrets   fleet's secret inventory: which node holds which secret, by fingerprint
 *
 * ── WHAT IS NOT HERE, AND WHY ───────────────────────────────────────────────
 * Passkeys, the password, two-factor and the browser's own sessions are Better Auth's:
 * they need a WebAuthn ceremony or the session token in the browser, and no service
 * contract exposes them. The dashboard calls the auth client for those, and this
 * module carries only what the services own.
 *
 * ── WHY `notChecked` AND `denied` ARE TWO LISTS ─────────────────────────────
 * A source that failed and a source this caller may not read are different facts with
 * different next steps ("try again" against "ask an administrator"). Both leave their
 * block empty, and neither is ever drawn as a healthy zero.
 *
 * ── WHY A SECRET IS NEVER A VALUE ──────────────────────────────────────────
 * Fingerprints, generations and counts only. The database URL of the node carries a
 * password, so it travels masked.
 *
 * Every exported symbol is prefixed `setting…`: `index.ts` re-exports every module with
 * `export *`.
 */

// ─── Step-up and profile (account) ──────────────────────────────────────────

/** What the caller's session proved, and when it stops counting. Dates are ISO strings. */
export const settingStepUpSchema = z.object({
    /** A proof of any kind exists inside the window. */
    steppedUp: z.boolean(),
    /** The stricter question a destructive action asks: the proof is a passkey. */
    critical: z.boolean(),
    method: z.enum(['passkey', 'totp']).nullable(),
    verifiedAt: z.string().nullable(),
    expiresAt: z.string().nullable(),
    windowSeconds: z.number(),
})
export type SettingStepUp = z.output<typeof settingStepUpSchema>

export const settingProfileSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    emailVerified: z.boolean(),
    image: z.string().nullable(),
    /** The platform role's name, or null when the account has none. */
    role: z.string().nullable(),
    createdAt: z.string(),
})
export type SettingProfile = z.output<typeof settingProfileSchema>

/** How many rows an account deletion would cascade away because the caller owns them. */
export const settingOwnedResourceCountsSchema = z.object({
    groups: z.number().int().nonnegative(),
    projects: z.number().int().nonnegative(),
    environments: z.number().int().nonnegative(),
    environmentTemplates: z.number().int().nonnegative(),
    environmentVariables: z.number().int().nonnegative(),
    variableTemplates: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
})
export type SettingOwnedResourceCounts = z.output<
    typeof settingOwnedResourceCountsSchema
>

export const settingAccountSchema = z.object({
    profile: settingProfileSchema.nullable(),
    stepUp: settingStepUpSchema.nullable(),
    /** The preflight a delete needs before it can be acknowledged; null when it could not be read. */
    ownedResources: settingOwnedResourceCountsSchema.nullable(),
    /** Sources that did not answer: their blocks above are null, not empty. */
    notChecked: z.array(z.enum(['profile', 'stepUp', 'ownedResources'])),
    generatedAt: z.string(),
})
export type SettingAccount = z.output<typeof settingAccountSchema>

/** One session the caller holds, as the export lists it: no token. */
export const settingExportSessionSchema = z.object({
    id: z.string(),
    createdAt: z.string(),
    expiresAt: z.string(),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    impersonatedBy: z.string().nullable(),
})

/** One API key the caller holds: metadata only. */
export const settingExportApiKeySchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    createdAt: z.string(),
    expiresAt: z.string().nullable(),
    lastUsedAt: z.string().nullable(),
    enabled: z.boolean(),
})

/**
 * One passkey, without its public key or credential id.
 *
 * Those are what the authenticator verifies against; an export must not become a credential
 * dump. The device kind, sync state and transports are enough to recognise the passkey.
 */
export const settingExportPasskeySchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    createdAt: z.string().nullable(),
    deviceType: z.string().nullable(),
    backedUp: z.boolean(),
    transports: z.array(z.string()),
})

export const settingExportGrantSchema = z.object({
    roleName: z.string().nullable(),
    permissions: z.array(z.string()).nullable(),
    effect: z.enum(['allow', 'deny']),
    scopeType: z.string(),
    scopeId: z.string().nullable(),
    source: z.string(),
    createdAt: z.string(),
    expiresAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
})

export const settingExportOrganizationMembershipSchema = z.object({
    organizationId: z.string(),
    organizationName: z.string().nullable(),
    role: z.string(),
    joinedAt: z.string(),
})

export const settingExportProjectMembershipSchema = z.object({
    projectId: z.string(),
    projectName: z.string().nullable(),
    role: z.string(),
    invitedAt: z.string(),
    acceptedAt: z.string().nullable(),
})

export const settingExportGroupMembershipSchema = z.object({
    groupId: z.string(),
    groupName: z.string().nullable(),
    role: z.string(),
    createdAt: z.string(),
})

export const settingExportNotificationPreferencesSchema = z.object({
    enabled: z.boolean(),
    emailEnabled: z.boolean(),
    eventTypes: z.array(z.string()),
    minSeverity: z.string().nullable(),
    quietHoursEnabled: z.boolean(),
    quietHoursStart: z.string(),
    quietHoursEnd: z.string(),
    quietHoursTimezone: z.string(),
    quietHoursAllowCritical: z.boolean(),
    digestCadence: z.string(),
    digestHour: z.number().int(),
})

/** One push device; its endpoint and keys are the caller's own notification credentials. */
export const settingExportPushDeviceSchema = z.object({
    id: z.string(),
    endpoint: z.string(),
    deviceName: z.string().nullable(),
    userAgent: z.string().nullable(),
    isActive: z.boolean(),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
})

export const settingExportAuditEventSchema = z.object({
    id: z.number(),
    action: z.string(),
    actorId: z.string().nullable(),
    targetId: z.string().nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
})

/**
 * Everything the platform holds about the caller, in one document.
 *
 * Credential material is absent by construction: no password hash, session token, API key,
 * passkey public key, credential id or TOTP secret. `audit` is a bounded recent slice and
 * `auditTruncated` says so.
 */
export const settingAccountExportSchema = z.object({
    exportedAt: z.string(),
    profile: settingProfileSchema,
    sessions: z.array(settingExportSessionSchema),
    apiKeys: z.array(settingExportApiKeySchema),
    passkeys: z.array(settingExportPasskeySchema),
    twoFactorEnabled: z.boolean(),
    grants: z.array(settingExportGrantSchema),
    organizationMemberships: z.array(settingExportOrganizationMembershipSchema),
    projectMemberships: z.array(settingExportProjectMembershipSchema),
    groupMemberships: z.array(settingExportGroupMembershipSchema),
    notificationPreferences:
        settingExportNotificationPreferencesSchema.nullable(),
    pushDevices: z.array(settingExportPushDeviceSchema),
    audit: z.array(settingExportAuditEventSchema),
    auditTruncated: z.boolean(),
})
export type SettingAccountExport = z.output<typeof settingAccountExportSchema>

export const settingAccountDeletedSchema = z.object({
    deleted: z.literal(true),
})

/**
 * Delete the caller's account.
 *
 * `acknowledgeOwnedResources` is the explicit refusal gate: when the preflight counts are
 * non-zero, identity refuses the delete until the caller accepts that those rows are removed
 * with the account. Omitting it is the safe default.
 */
export const settingAccountDeleteInputSchema = z.object({
    acknowledgeOwnedResources: z.boolean().optional(),
})

// ─── This node ──────────────────────────────────────────────────────────────

/** The sources the node screen reads. */
export const settingNodeSourceSchema = z.enum([
    'managedWeb',
    'meshAgent',
    'instances',
    'config',
])
export type SettingNodeSource = z.output<typeof settingNodeSourceSchema>

/** The managed web app: whether it runs, where it is reached, and the reconciler's verdict. */
export const settingManagedWebSchema = z.object({
    enabled: z.boolean(),
    /** Its lifecycle belongs to the compose stack, so the controls here are refused. */
    external: z.boolean(),
    webHostname: z.string(),
    /** The custom public origin, or null when only the platform hostname answers. */
    customOrigin: z.string().nullable(),
    tunnel: z
        .object({
            tunnelId: z.string(),
            hostname: z.string(),
            providerId: z.string(),
        })
        .nullable(),
    /** `idle`, `converging`, `converged` or `degraded`; null when no supervisor is registered. */
    supervisorState: z.string().nullable(),
    /** Null when the supervisor is not registered: health is unknown, not false. */
    healthy: z.boolean().nullable(),
    detail: z.string().nullable(),
})
export type SettingManagedWeb = z.output<typeof settingManagedWebSchema>

export const settingMeshMemberSchema = z.object({
    nodeId: z.string(),
    /** The overlay address; empty for a node with no agent. */
    address: z.string(),
    /** True for the node this API runs on. */
    local: z.boolean(),
    /** The agent build, or null when it did not report one. */
    version: z.string().nullable(),
})
export type SettingMeshMember = z.output<typeof settingMeshMemberSchema>

/** This node's mesh agent: whether it answers, and the members it sees. */
export const settingMeshAgentSchema = z.object({
    available: z.boolean(),
    /** Why the agent did not answer, when `available` is false. */
    error: z.string().nullable(),
    members: z.array(settingMeshMemberSchema),
    replicas: z.number(),
})
export type SettingMeshAgent = z.output<typeof settingMeshAgentSchema>

/** A web app instance registered against the platform. */
export const settingAppInstanceSchema = z.object({
    id: z.string(),
    label: z.string(),
    kind: z.enum(['managed', 'external']),
    status: z.enum(['active', 'stale', 'revoked']),
    lastSeenAt: z.string(),
    createdAt: z.string(),
    expiresAt: z.string().optional(),
    revokedAt: z.string().nullable().optional(),
    tokenGeneration: z.number().int().positive().optional(),
    claims: z
        .object({
            kind: z.literal('app_instance'),
            scopes: z.array(z.string().min(1)).min(1),
        })
        .optional(),
})
export type SettingAppInstance = z.output<typeof settingAppInstanceSchema>

export const settingNodeRoleSchema = z.enum([
    'edge',
    'relay',
    'partition-owner',
    'observer',
])
export const settingRoutingModeSchema = z.enum([
    'latency',
    'balanced',
    'throughput',
    'resilience',
])
export const settingConsistencyModeSchema = z.enum(['ap', 'cp', 'hybrid'])

/** The configuration the node loads on startup. */
export const settingNodeConfigSchema = z.object({
    nodeId: z.string(),
    strategy: z.enum(['local', 'remote']),
    meshUrls: z.array(z.string()),
    /** The database URL with its password replaced; null when none is stored. */
    databaseUrlMasked: z.string().nullable(),
    configuredAt: z.string().nullable(),
    updatedAt: z.string(),
    region: z.string().nullable(),
    zone: z.string().nullable(),
    version: z.string().nullable(),
    roles: z.array(settingNodeRoleSchema),
    routingMode: settingRoutingModeSchema.nullable(),
    consistencyMode: settingConsistencyModeSchema.nullable(),
    lifecycleState: z.string().nullable(),
})
export type SettingNodeConfig = z.output<typeof settingNodeConfigSchema>

export const settingNodeSchema = z.object({
    managedWeb: settingManagedWebSchema.nullable(),
    meshAgent: settingMeshAgentSchema.nullable(),
    instances: z.array(settingAppInstanceSchema),
    config: settingNodeConfigSchema.nullable(),
    /** Sources that did not answer: their blocks above are null or empty, not healthy. */
    notChecked: z.array(settingNodeSourceSchema),
    /** Sources this caller may not read. */
    denied: z.array(settingNodeSourceSchema),
    generatedAt: z.string(),
})
export type SettingNode = z.output<typeof settingNodeSchema>

/**
 * Fields left out are kept as they are. `databaseUrl` is the exception that matters: omit it to keep
 * the stored URL, send `null` to clear it. The node id is not editable here.
 */
export const settingNodeConfigInputSchema = z.object({
    strategy: z.enum(['local', 'remote']).optional(),
    meshUrls: z.array(z.string()).optional(),
    databaseUrl: z.string().nullable().optional(),
    region: z.string().nullable().optional(),
    zone: z.string().nullable().optional(),
    version: z.string().nullable().optional(),
    roles: z.array(settingNodeRoleSchema).nullable().optional(),
    routingMode: settingRoutingModeSchema.nullable().optional(),
    consistencyMode: settingConsistencyModeSchema.nullable().optional(),
})
export type SettingNodeConfigInput = z.input<
    typeof settingNodeConfigInputSchema
>

export const settingDatabaseTestInputSchema = z.object({
    databaseUrl: z.string().min(1),
})

/** A settings write/probe names the node it targets; the BFF refuses a node it is not talking to. */
export const settingNodeConfigUpdateInputSchema =
    settingNodeConfigInputSchema.extend({ nodeId: z.string().min(1) })
export const settingDatabaseTestRequestSchema =
    settingDatabaseTestInputSchema.extend({ nodeId: z.string().min(1) })

/** `connected: false` is the ANSWER of a test that could not connect, not a failure of the test. */
export const settingDatabaseTestSchema = z.object({
    connected: z.boolean(),
    /** True when the database holds no platform tables yet; null when it could not be told. */
    isNewDatabase: z.boolean().nullable(),
    error: z.string().nullable(),
})
export type SettingDatabaseTest = z.output<typeof settingDatabaseTestSchema>

export const settingManagedWebOriginInputSchema = z.object({
    /** A domain or address; null clears the custom origin. */
    origin: z.string().min(1).nullable(),
})

export const settingManagedWebTunnelInputSchema = z.object({
    hostname: z.string().min(1),
})

export const settingAppInstanceRevokeInputSchema = z.object({
    instanceId: z.string().min(1),
})

export const settingAppInstanceRevokedSchema = z.object({
    revoked: z.boolean(),
})

export const settingAppInstanceRotateInputSchema = z.object({
    instanceId: z.string().min(1),
})

export const settingAppInstanceRotatedSchema = z.object({
    instanceId: z.string().min(1),
    appToken: z.string().min(1),
    expiresAt: z.string(),
    tokenGeneration: z.number().int().positive(),
})
export type SettingAppInstanceRotated = z.output<
    typeof settingAppInstanceRotatedSchema
>

// ─── Secrets ────────────────────────────────────────────────────────────────

export const settingSecretIdSchema = z.enum(['mesh', 'platform'])
export type SettingSecretId = z.output<typeof settingSecretIdSchema>

export const settingSecretNodeSchema = z.object({
    nodeId: z.string(),
    /** `unreachable`: the node did not answer, so what it holds is unknown. */
    status: z.enum(['current', 'stale', 'missing', 'unreachable']),
    generation: z.number().nullable(),
    fingerprint: z.string().nullable(),
    adoptedAt: z.string().nullable(),
})
export type SettingSecretNode = z.output<typeof settingSecretNodeSchema>

export const settingSecretSchema = z.object({
    id: settingSecretIdSchema,
    purpose: z.string(),
    /** What reads the secret. */
    consumers: z.array(z.string()),
    /** The fingerprint most nodes hold. Never the value. */
    currentFingerprint: z.string().nullable(),
    currentGeneration: z.number().nullable(),
    /** Generations still accepted besides the current one, newest first. */
    earlierGenerations: z.array(z.number()),
    nodes: z.array(settingSecretNodeSchema),
    /** Nodes not on the current value, including those that did not answer. */
    behind: z.number(),
})
export type SettingSecret = z.output<typeof settingSecretSchema>

export const settingSecretsSchema = z.object({
    secrets: z.array(settingSecretSchema),
    notChecked: z.array(z.enum(['inventory'])),
    denied: z.array(z.enum(['inventory'])),
    generatedAt: z.string(),
})
export type SettingSecrets = z.output<typeof settingSecretsSchema>

/** How many stored (encrypted) values sit under each key generation: the figure to read before retiring one. */
export const settingStoredSecretsSchema = z.object({
    byGeneration: z.array(
        z.object({ generation: z.number(), rows: z.number() })
    ),
    /** Values from before generations existed. */
    legacy: z.number(),
    /** Values never sealed. */
    plaintext: z.number(),
})
export type SettingStoredSecrets = z.output<typeof settingStoredSecretsSchema>

export const settingSecretRotatedSchema = z.object({
    /** The generation that is current after the call. Never a value. */
    generation: z.number(),
})

export const settingSecretRetireInputSchema = z.object({
    generation: z.number().int().positive(),
})

export const settingSecretRetiredSchema = z.object({
    /** The generation that is current, and was left alone. */
    generation: z.number(),
    /** Nodes told to stop accepting the retired generation. */
    reached: z.array(z.string()),
    /** Nodes that could not be reached. */
    unreachable: z.array(z.string()),
})
export type SettingSecretRetired = z.output<typeof settingSecretRetiredSchema>

// ─── Procedures ─────────────────────────────────────────────────────────────

const accountOps = standard.zod(settingAccountSchema, 'settingAccount')
const stepUpOps = standard.zod(settingStepUpSchema, 'settingStepUp')
const accountExportOps = standard.zod(
    settingAccountExportSchema,
    'settingAccountExport'
)
const accountDeleteOps = standard.zod(
    settingAccountDeletedSchema,
    'settingAccountDelete'
)
const nodeOps = standard.zod(settingNodeSchema, 'settingNode')
const nodeConfigOps = standard.zod(settingNodeConfigSchema, 'settingNodeConfig')
const databaseTestOps = standard.zod(
    settingDatabaseTestSchema,
    'settingDatabaseTest'
)
const managedWebOps = standard.zod(settingManagedWebSchema, 'settingManagedWeb')
const appInstanceOps = standard.zod(
    settingAppInstanceRevokedSchema,
    'settingAppInstance'
)
const appInstanceRotateOps = standard.zod(
    settingAppInstanceRotatedSchema,
    'settingAppInstanceRotate'
)
const secretsOps = standard.zod(settingSecretsSchema, 'settingSecrets')
const storedOps = standard.zod(settingStoredSecretsSchema, 'settingStored')
const rotateOps = standard.zod(settingSecretRotatedSchema, 'settingRotate')
const retireOps = standard.zod(settingSecretRetiredSchema, 'settingRetire')

/** The profile and the step-up state, in one round trip. */
export const settingAccountGetContract = accountOps
    .list()
    .path('/settings/account')
    .input(z.object({}).optional())
    .output(settingAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Whether the caller's session has proved a passkey recently. A read, never the gate. */
export const settingStepUpGetContract = stepUpOps
    .list()
    .path('/settings/account/step-up')
    .input(z.object({}).optional())
    .output(settingStepUpSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Everything the platform holds about the caller, as one document to download. */
export const settingAccountExportContract = accountExportOps
    .list()
    .path('/settings/account/export')
    .input(z.object({}).optional())
    .output(settingAccountExportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Delete the CALLER's account. Identity requires a passkey proof inside the window and refuses the last
 * platform super admin; this procedure forwards the session and returns the answer.
 */
export const settingAccountDeleteContract = accountDeleteOps
    .create()
    .path('/settings/account/delete')
    .input((b) => b.body(settingAccountDeleteInputSchema))
    .output(settingAccountDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The managed web app, the mesh agent, the app instances and the node configuration. */
export const settingNodeGetContract = nodeOps
    .list()
    .path('/settings/node')
    .input(z.object({}).optional())
    .output(settingNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Write the node's configuration file. The running service keeps its values until it restarts. */
export const settingNodeConfigUpdateContract = nodeConfigOps
    .create()
    .path('/settings/node/config')
    .input((b) => b.body(settingNodeConfigUpdateInputSchema))
    .output(settingNodeConfigSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        nodeScopeUnsupportedError(e),
    ])
    .build()

/** Probe a database URL without saving it. */
export const settingDatabaseTestContract = databaseTestOps
    .create()
    .path('/settings/node/database-test')
    .input((b) => b.body(settingDatabaseTestRequestSchema))
    .output(settingDatabaseTestSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        nodeScopeUnsupportedError(e),
    ])
    .build()

/** Turn the managed web app on or off. Answers the new state. */
export const settingManagedWebToggleContract = managedWebOps
    .create()
    .path('/settings/node/web/toggle')
    .input((b) => b.body(z.object({}).optional()))
    .output(settingManagedWebSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Restart the managed web container (this also turns it on). */
export const settingManagedWebRestartContract = managedWebOps
    .create()
    .path('/settings/node/web/restart')
    .input((b) => b.body(z.object({}).optional()))
    .output(settingManagedWebSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Set or clear the custom public origin. The app restarts with the new origin. */
export const settingManagedWebOriginContract = managedWebOps
    .create()
    .path('/settings/node/web/origin')
    .input((b) => b.body(settingManagedWebOriginInputSchema))
    .output(settingManagedWebSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create the web app's own tunnel on a hostname its zone owns. */
export const settingManagedWebTunnelEnableContract = managedWebOps
    .create()
    .path('/settings/node/web/tunnel/enable')
    .input((b) => b.body(settingManagedWebTunnelInputSchema))
    .output(settingManagedWebSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove the web app's own tunnel. */
export const settingManagedWebTunnelDisableContract = managedWebOps
    .create()
    .path('/settings/node/web/tunnel/disable')
    .input((b) => b.body(z.object({}).optional()))
    .output(settingManagedWebSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Revoke a registered web app instance: its token stops working. */
export const settingAppInstanceRevokeContract = appInstanceOps
    .create()
    .path('/settings/node/instances/revoke')
    .input((b) => b.body(settingAppInstanceRevokeInputSchema))
    .output(settingAppInstanceRevokedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Rotate a registered web app instance token; the new token is returned once. */
export const settingAppInstanceRotateContract = appInstanceRotateOps
    .create()
    .path('/settings/node/instances/rotate')
    .input((b) => b.body(settingAppInstanceRotateInputSchema))
    .output(settingAppInstanceRotatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Which node holds which secret, by fingerprint, and which nodes are behind. */
export const settingSecretsGetContract = secretsOps
    .list()
    .path('/settings/secrets')
    .input(z.object({}).optional())
    .output(settingSecretsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Counts every encrypted column, so the screen asks only while a retirement is being confirmed. */
export const settingSecretsStoredContract = storedOps
    .list()
    .path('/settings/secrets/stored')
    .input(z.object({}).optional())
    .output(settingStoredSecretsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Make a new generation of the platform secret current. Nothing is cut off. */
export const settingSecretsRotateContract = rotateOps
    .create()
    .path('/settings/secrets/rotate')
    .input((b) => b.body(z.object({}).optional()))
    .output(settingSecretRotatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Stop accepting an earlier generation on every reachable node. Refused until every reachable node holds the current one. */
export const settingSecretsRetireContract = retireOps
    .create()
    .path('/settings/secrets/retire')
    .input((b) => b.body(settingSecretRetireInputSchema))
    .output(settingSecretRetiredSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const settingsContract = oc.router({
    accountGet: settingAccountGetContract,
    stepUpGet: settingStepUpGetContract,
    accountExport: settingAccountExportContract,
    accountDelete: settingAccountDeleteContract,
    nodeGet: settingNodeGetContract,
    nodeConfigUpdate: settingNodeConfigUpdateContract,
    databaseTest: settingDatabaseTestContract,
    managedWebToggle: settingManagedWebToggleContract,
    managedWebRestart: settingManagedWebRestartContract,
    managedWebOrigin: settingManagedWebOriginContract,
    managedWebTunnelEnable: settingManagedWebTunnelEnableContract,
    managedWebTunnelDisable: settingManagedWebTunnelDisableContract,
    appInstanceRevoke: settingAppInstanceRevokeContract,
    appInstanceRotate: settingAppInstanceRotateContract,
    secretsGet: settingSecretsGetContract,
    secretsStored: settingSecretsStoredContract,
    secretsRotate: settingSecretsRotateContract,
    secretsRetire: settingSecretsRetireContract,
})
