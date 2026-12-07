import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The effective-configuration facade — what `deployer config *` reads.
 *
 * ── WHAT IT IS, AND WHAT IT IS NOT ─────────────────────────────────────────
 * This is a COMPOSITION of the configuration the platform already owns: the
 * node's persisted row, the ingress lane settings and the managed-web flag. It
 * does not invent a second store, and it never returns a credential: the database
 * URL travels masked (`settings.node.config.databaseUrlMasked`).
 *
 * `deployment.*` (mode, image source) is deliberately absent. Those are facts
 * about the operator's laptop and the artifact resolver, not about the platform
 * process; the CLI merges them into `config export` locally.
 *
 * ── WHY WRITES LIVE HERE AT ALL ────────────────────────────────────────────
 * `config.set` forwards to the SAME owner writes the UI uses (the fleet's node
 * config update, the managed-web toggle/origin). Keys whose owner needs a
 * configurator interaction (network lanes, swarm participation) answer
 * `{ applied: false, needsInteraction: true, ... }` instead of guessing. There is
 * no CLI-only setter.
 */

export const configNodeSchema = z.object({
    id: z.string(),
    strategy: z.enum(['local', 'remote']),
    version: z.string().nullable(),
    configuredAt: z.string().nullable(),
})
export type ConfigNode = z.output<typeof configNodeSchema>

export const configDatabaseSchema = z.object({
    /** Where the Postgres this node uses was provisioned. Derived from the bootstrap strategy. */
    provisioning: z.enum(['local', 'external']),
    /** The connection URL with its password replaced; null when none is stored. */
    urlMasked: z.string().nullable(),
})
export type ConfigDatabase = z.output<typeof configDatabaseSchema>

export const configNetworkSchema = z.object({
    publicDomain: z.string().nullable(),
    privateDomain: z.string(),
    consoleVisibility: z.enum(['private', 'public']),
    /** The public lane's edge provider id, when one is configured. */
    edge: z.string().nullable(),
    publicLane: z.enum([
        'serving',
        'off',
        'paused',
        'notConfigured',
        'unverified',
    ]),
})
export type ConfigNetwork = z.output<typeof configNetworkSchema>

export const configDashboardSchema = z.object({
    managed: z.boolean(),
    origin: z.string().nullable(),
})
export type ConfigDashboard = z.output<typeof configDashboardSchema>

export const configSwarmSchema = z.object({
    mode: z.enum(['create', 'join']),
    policy: z.enum(['auto', 'manager', 'worker']),
})
export type ConfigSwarm = z.output<typeof configSwarmSchema>

export const configSourceSchema = z.enum([
    'node',
    'network',
    'dashboard',
    'swarm',
    'default',
])
export type ConfigSource = z.output<typeof configSourceSchema>

export const effectiveConfigSchema = z.object({
    node: configNodeSchema,
    database: configDatabaseSchema,
    network: configNetworkSchema,
    dashboard: configDashboardSchema,
    swarm: configSwarmSchema,
    /**
     * Blocks that could not be read. A failed source leaves its fields at their
     * documented defaults rather than pretending the platform is unconfigured.
     */
    notChecked: z.array(configSourceSchema),
    generatedAt: z.string(),
})
export type EffectiveConfig = z.output<typeof effectiveConfigSchema>

/** One dotted key of the effective document. */
export const configValueSchema = z.object({
    key: z.string(),
    found: z.boolean(),
    value: z.unknown(),
    /** True when the value is a credential representation (only the masked form is ever returned). */
    redacted: z.boolean(),
    source: configSourceSchema.nullable(),
})
export type ConfigValue = z.output<typeof configValueSchema>

export const configValueQuerySchema = z.object({
    key: z.string().min(1).max(200),
})

/**
 * The result of a `config.set`.
 *
 * `applied` false is a NORMAL answer, not an error: the key may need a
 * configurator interaction (network/swarm) or may not be a writable key at all.
 * `code` names which, so the CLI can print the next step instead of parsing a
 * message.
 */
export const configApplyCodeSchema = z.enum([
    'applied',
    'unchanged',
    'unsupported_key',
    'invalid_value',
    'requires_configurator',
    'owner_unavailable',
])
export type ConfigApplyCode = z.output<typeof configApplyCodeSchema>

export const configApplySchema = z.object({
    key: z.string(),
    applied: z.boolean(),
    /** True when the CLI should open the configurator instead of retrying blindly. */
    needsInteraction: z.boolean(),
    /** The configurator session to open, when the owner returned one. */
    session: z
        .object({ id: z.string(), url: z.string().nullable() })
        .nullable(),
    code: configApplyCodeSchema,
    /** One line the operator can act on; never a stack trace. */
    reason: z.string().nullable(),
    /** The fresh document after a successful apply; null when nothing was written. */
    effective: effectiveConfigSchema.nullable(),
})
export type ConfigApply = z.output<typeof configApplySchema>

export const configSetInputSchema = z.object({
    /** A dotted key from the effective document, e.g. `node.region`, `dashboard.origin`. */
    key: z.string().min(1).max(200),
    /** JSON scalar or list, as the CLI received it. The owner validates the real type. */
    value: z.unknown(),
})
export type ConfigSetInput = z.input<typeof configSetInputSchema>

export const configDiffEntrySchema = z.object({
    key: z.string(),
    current: z.unknown(),
    /** The documented default for this surface. */
    expected: z.unknown(),
    changed: z.boolean(),
})
export type ConfigDiffEntry = z.output<typeof configDiffEntrySchema>

export const configDiffSchema = z.object({
    entries: z.array(configDiffEntrySchema),
    notChecked: z.array(configSourceSchema),
    generatedAt: z.string(),
})
export type ConfigDiff = z.output<typeof configDiffSchema>

const effectiveOps = standard.zod(effectiveConfigSchema, 'configEffective')
const valueOps = standard.zod(configValueSchema, 'configValue')
const applyOps = standard.zod(configApplySchema, 'configApply')
const exportOps = standard.zod(effectiveConfigSchema, 'configExport')
const diffOps = standard.zod(configDiffSchema, 'configDiff')

/** The whole effective configuration, redacted. */
export const configEffectiveContract = effectiveOps
    .list()
    .path('/config')
    .input(z.object({}).optional())
    .output(effectiveConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One dotted key from the same document. `found: false` is an answer, not a 404. */
export const configGetContract = valueOps
    .list()
    .path('/config/value')
    .input((b) => b.query(configValueQuerySchema))
    .output(configValueSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Validate and apply one key through its owner. A key that needs the
 * configurator answers `applied: false, needsInteraction: true`.
 */
export const configSetContract = applyOps
    .create()
    .path('/config/value')
    .input((b) => b.body(configSetInputSchema))
    .output(configApplySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The effective document as the CLI's export source. Redaction is already applied. */
export const configExportContract = exportOps
    .list()
    .path('/config/export')
    .input(z.object({}).optional())
    .output(effectiveConfigSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Current values against the documented defaults. */
export const configDiffContract = diffOps
    .list()
    .path('/config/diff')
    .input(z.object({}).optional())
    .output(configDiffSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const configContract = oc.router({
    effective: configEffectiveContract,
    get: configGetContract,
    set: configSetContract,
    export: configExportContract,
    diff: configDiffContract,
})

export type ConfigContract = typeof configContract
