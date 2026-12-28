import * as fs from 'node:fs'

import { Effect } from 'effect'
import z from 'zod/v4'

import { LocalDatabaseError } from '@deployer/node-state/database/errors'
import type { NodeConfigRow } from '@deployer/node-state/nodes/node-config.repository'

import { deriveColumnKeyRing } from '../../../config/drizzle/sealing'

import {
    PROJECTION_APP_PURPOSES,
    PROJECTION_APP_ROLES,
    type ProjectionAppRole,
} from './projection-app-roles'
import {
    derivePurposeKeyRing,
    LEGACY_V2_PURPOSE_NAMES,
    legacyPurposeKeyRing,
    PURPOSE_NAMES,
    type PurposeKeyRing,
    type PurposeName,
    type RootSecretRing,
} from './purpose-keys'

export const NODE_SECRETS_PROJECTION_DEFAULT_PATH =
    '/run/deployer-secrets/node-secrets.json'

const nonEmptyString = z
    .string()
    .min(1)
    .refine((value) => value.trim().length > 0, 'must not be blank')

const hex64 = z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'must be 64 lowercase hexadecimal characters')

const previousSecretSchema = z
    .object({
        generation: z.number().int().positive(),
        value: nonEmptyString,
    })
    .strict()

const scanConfigSchema = z
    .object({
        autoScan: z.boolean(),
        scanners: z.array(z.enum(['trivy', 'grype', 'dive'])),
    })
    .strict()

/** The public swarm fields only: a projection must never carry the join token. */
const publicSwarmConfigSchema = z
    .object({
        mode: z.enum(['create', 'join']),
        policy: z.enum(['auto', 'manager', 'worker']),
        advertiseAddr: z.string().nullable(),
        joinAddrs: z.array(z.string()),
    })
    .strict()

const nodeProjectionSchema = z
    .object({
        nodeId: nonEmptyString,
        strategy: z.enum(['local', 'remote']),
        setupState: z.enum([
            'not_started',
            'setup_in_progress',
            'setup_done',
            'upgrade_pending',
            'upgrade_in_progress',
            'upgrade_failed',
        ]),
        deployerVersion: z.string().nullable(),
        upgradedAtVersion: z.string().nullable(),
        meshUrlsSnapshot: z.array(z.string()),
        databaseProvisioning: z.enum(['local', 'external']).nullable(),
        configuredAt: z.string().nullable(),
        updatedAt: nonEmptyString,
        scanConfig: scanConfigSchema.nullable(),
        postSetupFlags: z.record(z.string(), z.string()).nullable(),
        swarmConfig: publicSwarmConfigSchema.nullable(),
    })
    .strict()

export const nodeSecretsProjectionV1Schema = z
    .object({
        v: z.literal(1),
        generation: z.number().int().positive(),
        writtenAt: nonEmptyString,
        nodeId: nonEmptyString,
        platformSecret: nonEmptyString.nullable(),
        platformSecretPrevious: z.array(previousSecretSchema),
        databaseUrl: z.string().nullable(),
        node: nodeProjectionSchema,
    })
    .strict()

/** Kept for callers that imported the original v1 schema name. */
export const nodeSecretsProjectionSchema = nodeSecretsProjectionV1Schema

const purposeKeyEntrySchema = z
    .object({
        generation: z.number().int().positive(),
        key: hex64,
    })
    .strict()

const purposeRingSchema = z
    .object({
        current: hex64,
        previous: z.array(purposeKeyEntrySchema),
    })
    .strict()

const purposesSchema = z
    .object({
        session: purposeRingSchema,
        column: purposeRingSchema,
        claim: purposeRingSchema,
        ingress: purposeRingSchema,
        workload: purposeRingSchema,
    })
    .strict()

export const nodeSecretsProjectionV2Schema = z
    .object({
        v: z.literal(2),
        generation: z.number().int().positive(),
        writtenAt: nonEmptyString,
        nodeId: nonEmptyString,
        purposes: purposesSchema.nullable(),
        databaseUrl: z.string().nullable(),
        node: nodeProjectionSchema,
    })
    .strict()
    .superRefine((value, ctx) => {
        if (value.purposes === null) return
        for (const purpose of LEGACY_V2_PURPOSE_NAMES) {
            const ring = value.purposes[purpose]
            const seen = new Set<number>()
            ring.previous.forEach((entry, index) => {
                if (entry.generation >= value.generation) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [
                            'purposes',
                            purpose,
                            'previous',
                            index,
                            'generation',
                        ],
                        message:
                            'previous generation must be lower than the projection generation',
                    })
                }
                if (seen.has(entry.generation)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [
                            'purposes',
                            purpose,
                            'previous',
                            index,
                            'generation',
                        ],
                        message: 'previous generations must be unique',
                    })
                }
                seen.add(entry.generation)
            })
        }
    })

const appPurposesSchema = z
    .object({
        session: purposeRingSchema.optional(),
        column: purposeRingSchema.optional(),
        claim: purposeRingSchema.optional(),
        ingress: purposeRingSchema.optional(),
        workload: purposeRingSchema.optional(),
        backup: purposeRingSchema.optional(),
        sso: purposeRingSchema.optional(),
        'sso-legacy': purposeRingSchema.optional(),
    })
    .strict()

export const nodeSecretsProjectionV3Schema = z
    .object({
        v: z.literal(3),
        generation: z.number().int().positive(),
        writtenAt: nonEmptyString,
        nodeId: nonEmptyString,
        app: z.enum(PROJECTION_APP_ROLES),
        purposes: appPurposesSchema,
        databaseUrl: z.string().nullable(),
        node: nodeProjectionSchema,
    })
    .strict()
    .superRefine((value, ctx) => {
        const expected = new Set<PurposeName>(
            PROJECTION_APP_PURPOSES[value.app]
        )
        for (const purpose of PURPOSE_NAMES) {
            const ring = value.purposes[purpose]
            if (!expected.has(purpose)) {
                if (ring !== undefined) {
                    ctx.addIssue({
                        code: 'custom',
                        path: ['purposes', purpose],
                        message: 'purpose is not allowed for this app',
                    })
                }
                continue
            }
            if (ring === undefined) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['purposes', purpose],
                    message: 'required purpose is missing for this app',
                })
                continue
            }
            const seen = new Set<number>()
            ring.previous.forEach((entry, index) => {
                if (entry.generation >= value.generation) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [
                            'purposes',
                            purpose,
                            'previous',
                            index,
                            'generation',
                        ],
                        message:
                            'previous generation must be lower than the projection generation',
                    })
                }
                if (seen.has(entry.generation)) {
                    ctx.addIssue({
                        code: 'custom',
                        path: [
                            'purposes',
                            purpose,
                            'previous',
                            index,
                            'generation',
                        ],
                        message: 'previous generations must be unique',
                    })
                }
                seen.add(entry.generation)
            })
        }
    })

export type NodeSecretsProjectionV1 = z.infer<
    typeof nodeSecretsProjectionV1Schema
>
export type NodeSecretsProjectionV2 = z.infer<
    typeof nodeSecretsProjectionV2Schema
>
export type NodeSecretsProjectionV3 = z.infer<
    typeof nodeSecretsProjectionV3Schema
>
export type NodeSecretsProjection =
    NodeSecretsProjectionV1 | NodeSecretsProjectionV2 | NodeSecretsProjectionV3

export type NodeSecretsProjectionReadResult =
    | { readonly kind: 'missing' }
    | {
          readonly kind: 'found'
          readonly projection: NodeSecretsProjection
          readonly row: NodeConfigRow
      }

export type NodeSecretsProjectionIdentity = {
    readonly nodeId?: string | null
    readonly agentId?: string | null
}

export type NodeSecretsProjectionReaderOptions = {
    readonly path?: string
    /** The node's public identity, when the agent can be asked. */
    readonly identity?: () =>
        | NodeSecretsProjectionIdentity
        | null
        | Promise<NodeSecretsProjectionIdentity | null>
    /** Fail closed when the identity cannot be resolved instead of skipping the identity check. */
    readonly requireIdentity?: boolean
    /** Accept v1 projections (legacy raw-root files) when `NODE_CONFIG_SOURCE` is not `projection`. */
    readonly allowLegacyV1?: boolean
    /** Accept the legacy single-file v2 projection (never with an app role). Defaults to false. */
    readonly allowLegacyV2?: boolean
    /** The app role this reader serves; when set, only a matching v3 projection is accepted. */
    readonly app?: ProjectionAppRole
    /** Injectable for tests; defaults to Effect.logWarning. */
    readonly warn?: (message: string) => Effect.Effect<void>
}

export type NodeSecretsProjectionParseResult =
    | { readonly ok: true; readonly value: NodeSecretsProjection }
    | { readonly ok: false; readonly reason: string }

export type NodeSecretsProjectionParseOptions = {
    /** Defaults to false: legacy v1 projections are not accepted. */
    readonly allowLegacyV1?: boolean
    /** Defaults to false: legacy single-file v2 projections are not accepted. */
    readonly allowLegacyV2?: boolean
    /** The app role the reader serves; v3 projections must match it. */
    readonly app?: ProjectionAppRole
}

const summarizeIssues = (
    issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly code: string
    }[]
): string =>
    issues
        .map((issue) => {
            const path = issue.path.map(String).join('.') || 'root'
            return `${path}:${issue.code}`
        })
        .join(',')

const contractViolation = (
    issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly code: string
    }[]
): NodeSecretsProjectionParseResult => ({
    ok: false,
    reason: `projection contract violation (${summarizeIssues(issues)})`,
})

export function parseNodeSecretsProjection(
    raw: string,
    options: NodeSecretsProjectionParseOptions = {}
): NodeSecretsProjectionParseResult {
    let decoded: unknown
    try {
        decoded = JSON.parse(raw)
    } catch {
        return { ok: false, reason: 'projection file is not valid JSON' }
    }
    if (
        typeof decoded !== 'object' ||
        decoded === null ||
        Array.isArray(decoded)
    ) {
        return { ok: false, reason: 'projection file must be a JSON object' }
    }
    const record = decoded as Record<string, unknown>
    if (!('v' in record)) {
        return { ok: false, reason: 'projection file is missing v' }
    }
    if (record.v === 1) {
        if (options.allowLegacyV1 !== true) {
            return { ok: false, reason: 'legacy projection v1 is not accepted' }
        }
        if (options.app !== undefined) {
            return {
                ok: false,
                reason: 'per-app projection reader does not accept legacy projection v1',
            }
        }
        const parsed = nodeSecretsProjectionV1Schema.safeParse(decoded)
        if (!parsed.success) return contractViolation(parsed.error.issues)
        if (parsed.data.node.nodeId !== parsed.data.nodeId) {
            return {
                ok: false,
                reason: 'projection nodeId does not match node.nodeId',
            }
        }
        return { ok: true, value: parsed.data }
    }
    if (record.v === 2) {
        if (options.allowLegacyV2 !== true) {
            return { ok: false, reason: 'legacy projection v2 is not accepted' }
        }
        if (options.app !== undefined) {
            return {
                ok: false,
                reason: 'per-app projection reader does not accept legacy projection v2',
            }
        }
        const parsed = nodeSecretsProjectionV2Schema.safeParse(decoded)
        if (!parsed.success) return contractViolation(parsed.error.issues)
        if (parsed.data.node.nodeId !== parsed.data.nodeId) {
            return {
                ok: false,
                reason: 'projection nodeId does not match node.nodeId',
            }
        }
        return { ok: true, value: parsed.data }
    }
    if (record.v !== 3) {
        return { ok: false, reason: 'unsupported projection version' }
    }
    const parsed = nodeSecretsProjectionV3Schema.safeParse(decoded)
    if (!parsed.success) return contractViolation(parsed.error.issues)
    if (parsed.data.node.nodeId !== parsed.data.nodeId) {
        return {
            ok: false,
            reason: 'projection nodeId does not match node.nodeId',
        }
    }
    if (options.app === undefined) {
        return {
            ok: false,
            reason: 'projection app role is required for projection v3',
        }
    }
    if (parsed.data.app !== options.app) {
        return {
            ok: false,
            reason: `projection app mismatch (reader expects ${options.app}, projection is ${parsed.data.app})`,
        }
    }
    return { ok: true, value: parsed.data }
}

export function nodeConfigRowFromProjection(
    projection: NodeSecretsProjection
): NodeConfigRow {
    const node = projection.node
    let platformSecret: {
        platformSecret: string | null
        platformSecretGeneration: number
        platformSecretPrevious: { generation: number; value: string }[]
    }
    if (projection.v === 1) {
        platformSecret = {
            platformSecret: projection.platformSecret,
            platformSecretGeneration: projection.generation,
            platformSecretPrevious: projection.platformSecretPrevious.map(
                (entry) => ({
                    ...entry,
                })
            ),
        }
    } else {
        const claim =
            projection.v === 2
                ? (projection.purposes?.claim ?? null)
                : (projection.purposes.claim ?? null)
        platformSecret =
            claim === null
                ? {
                      platformSecret: null,
                      platformSecretGeneration: projection.generation,
                      platformSecretPrevious: [],
                  }
                : {
                      // Legacy PlatformSecret maps to the `claim` purpose in projection v2/v3.
                      platformSecret: claim.current,
                      platformSecretGeneration: projection.generation,
                      platformSecretPrevious: claim.previous.map((entry) => ({
                          generation: entry.generation,
                          value: entry.key,
                      })),
                  }
    }
    return {
        id: 1,
        nodeId: projection.nodeId,
        strategy: node.strategy,
        setupState: node.setupState,
        deployerVersion: node.deployerVersion,
        upgradedAtVersion: node.upgradedAtVersion,
        meshUrlsSnapshot: [...node.meshUrlsSnapshot],
        databaseUrl: projection.databaseUrl,
        databaseProvisioning: node.databaseProvisioning,
        configuredAt: node.configuredAt,
        peerServiceToken: null,
        peerServiceTokenExpiresAt: null,
        updatedAt: node.updatedAt,
        ...platformSecret,
        platformSecretUpdatedAt: null,
        scanConfig:
            node.scanConfig === null
                ? null
                : {
                      autoScan: node.scanConfig.autoScan,
                      scanners: [...node.scanConfig.scanners],
                  },
        postSetupFlags:
            node.postSetupFlags === null ? null : { ...node.postSetupFlags },
        swarmConfig:
            node.swarmConfig === null
                ? null
                : {
                      mode: node.swarmConfig.mode,
                      policy: node.swarmConfig.policy,
                      advertiseAddr: node.swarmConfig.advertiseAddr,
                      joinToken: null,
                      joinAddrs: [...node.swarmConfig.joinAddrs],
                  },
    }
}

/** The v1 projection's raw root ring, or null when it carried no platform secret. */
export function rootRingOfProjection(
    projection: NodeSecretsProjectionV1
): RootSecretRing | null {
    const value = projection.platformSecret
    if (value === null || value === '') return null
    return {
        generation: projection.generation,
        value,
        previous: projection.platformSecretPrevious.map((entry) => ({
            generation: entry.generation,
            value: entry.value,
        })),
    }
}

const toPurposeKeyRing = (
    generation: number,
    ring: {
        readonly current: string
        readonly previous: readonly {
            readonly generation: number
            readonly key: string
        }[]
    }
): PurposeKeyRing => ({
    generation,
    current: ring.current,
    previous: ring.previous.map((entry) => ({
        generation: entry.generation,
        key: entry.key,
    })),
})

/**
 * The ring for one purpose. In v3 each app file carries its exact purpose subset under the
 * top-level generation; in v2 each of the five purposes has its own ring with `backup` mapping to
 * the legacy `claim` ring and `sso` to the legacy `session` ring (`sso-legacy` absent). In v1 the
 * raw root ring maps directly for legacy compatibility purposes (`session`, `claim`, `backup`,
 * `sso`), while `column` derives via the validated column-key path, `ingress`/`workload` derive
 * HKDF rings and `sso-legacy` derives the exact legacy SSO hash.
 */
export function projectionPurposeRing(
    projection: NodeSecretsProjection,
    purpose: PurposeName
): PurposeKeyRing | null {
    if (projection.v === 3) {
        const ring = projection.purposes[purpose]
        return ring === undefined
            ? null
            : toPurposeKeyRing(projection.generation, ring)
    }
    if (projection.v === 2) {
        const purposes = projection.purposes
        if (purposes === null) return null
        if ((LEGACY_V2_PURPOSE_NAMES as readonly string[]).includes(purpose)) {
            const key = purpose as (typeof LEGACY_V2_PURPOSE_NAMES)[number]
            return toPurposeKeyRing(projection.generation, purposes[key])
        }
        // Legacy PlatformSecret (backup) maps to v2 claim; legacy SSO sealing read the session key.
        if (purpose === 'backup') {
            return toPurposeKeyRing(projection.generation, purposes.claim)
        }
        if (purpose === 'sso') {
            return toPurposeKeyRing(projection.generation, purposes.session)
        }
        return null
    }
    const root = rootRingOfProjection(projection)
    if (root === null) return null
    if (purpose === 'column') return deriveColumnKeyRing(root)
    if (
        purpose === 'ingress' ||
        purpose === 'workload' ||
        purpose === 'sso-legacy'
    ) {
        return derivePurposeKeyRing(root, purpose)
    }
    return legacyPurposeKeyRing(root)
}

/**
 * The column-key ring: v2 uses the `column` purpose keys; v1 derives `column` from the raw root
 * ring with the same HKDF derivation and weak-root validation the sealed column codec always used.
 */
export function columnKeyRingOfProjection(
    projection: NodeSecretsProjection
): PurposeKeyRing | null {
    return projectionPurposeRing(projection, 'column')
}

const errnoCode = (cause: unknown): string => {
    if (typeof cause === 'object' && cause !== null && 'code' in cause) {
        const code = (cause as { readonly code?: unknown }).code
        if (typeof code === 'string' && code.length > 0) return code
    }
    return 'unknown'
}

const projectionReadError = (reason: string): LocalDatabaseError =>
    new LocalDatabaseError({
        operation: 'read node secrets projection',
        reason,
    })

type ProjectionCache = {
    readonly mtimeMs: number
    readonly ctimeMs: number
    readonly size: number
    readonly ino: number
    readonly generation: number
    readonly projection: NodeSecretsProjection
    readonly row: NodeConfigRow
}

/**
 * The read side of the agent's node-secrets projection.
 *
 * Re-stats on every access (the reader is on the secret/DSN path and rotation must be observed without a
 * restart). The parsed row is cached by file identity + mtime + generation; a lower generation than one
 * already accepted fails closed, and no error or warning ever includes a file value.
 */
export class NodeSecretsProjectionReader {
    private readonly path: string
    private readonly identity:
        | (() =>
              | NodeSecretsProjectionIdentity
              | null
              | Promise<NodeSecretsProjectionIdentity | null>)
        | undefined
    private readonly warn: (message: string) => Effect.Effect<void>
    private readonly requireIdentity: boolean
    private readonly allowLegacyV1: boolean
    private readonly allowLegacyV2: boolean
    private readonly app: ProjectionAppRole | undefined
    private cache: ProjectionCache | null = null
    private lastGeneration = 0
    private seenProjection = false
    private warnedMode: number | null = null
    private warnedLegacy = false

    constructor(options: NodeSecretsProjectionReaderOptions = {}) {
        this.path = options.path ?? NODE_SECRETS_PROJECTION_DEFAULT_PATH
        this.identity = options.identity
        this.warn =
            options.warn ?? ((message: string) => Effect.logWarning(message))
        this.requireIdentity = options.requireIdentity === true
        this.allowLegacyV1 = options.allowLegacyV1 === true
        this.allowLegacyV2 = options.allowLegacyV2 === true
        this.app = options.app
    }

    /** The cached projection, or null. Never reads the filesystem. */
    currentProjection(): NodeSecretsProjection | null {
        return this.cache?.projection ?? null
    }

    /** True once any successful read has observed a projection; stays true across failures. */
    hasSeenProjection(): boolean {
        return this.seenProjection
    }

    read(): Effect.Effect<NodeSecretsProjectionReadResult, LocalDatabaseError> {
        return Effect.gen({ self: this }, function* () {
            const stat = yield* Effect.try({
                try: () => {
                    try {
                        return fs.lstatSync(this.path)
                    } catch (cause) {
                        if (errnoCode(cause) === 'ENOENT') return null
                        throw cause
                    }
                },
                catch: (cause) => {
                    this.cache = null
                    return projectionReadError(
                        `projection file could not be inspected (${errnoCode(cause)})`
                    )
                },
            })
            if (stat === null) {
                this.cache = null
                return { kind: 'missing' } as const
            }
            if (stat.isSymbolicLink()) {
                this.cache = null
                return yield* Effect.fail(
                    projectionReadError('projection file is a symlink')
                )
            }

            const mode = stat.mode & 0o777
            if ((mode & 0o077) === 0) {
                this.warnedMode = null
            } else if (this.warnedMode !== mode) {
                this.warnedMode = mode
                yield* this.warn(
                    `Node secrets projection file has group/other permission bits (mode ${mode.toString(8).padStart(3, '0')}); expected owner-only (0600)`
                )
            }

            if (
                this.cache !== null &&
                this.cache.mtimeMs === stat.mtimeMs &&
                this.cache.ctimeMs === stat.ctimeMs &&
                this.cache.size === stat.size &&
                this.cache.ino === stat.ino
            ) {
                this.seenProjection = true
                return {
                    kind: 'found',
                    projection: this.cache.projection,
                    row: this.cache.row,
                } as const
            }

            const raw = yield* Effect.try({
                try: () => fs.readFileSync(this.path, 'utf8'),
                catch: (cause) => {
                    this.cache = null
                    return projectionReadError(
                        `projection file could not be read (${errnoCode(cause)})`
                    )
                },
            })
            const parsed = parseNodeSecretsProjection(raw, {
                allowLegacyV1: this.allowLegacyV1,
                allowLegacyV2: this.allowLegacyV2,
                app: this.app,
            })
            if (!parsed.ok) {
                this.cache = null
                return yield* Effect.fail(projectionReadError(parsed.reason))
            }
            const projection = parsed.value

            const identity = yield* this.resolveIdentity()
            const expected =
                identity === null
                    ? []
                    : [identity.nodeId, identity.agentId].filter(
                          (value): value is string =>
                              typeof value === 'string' &&
                              value.trim().length > 0
                      )
            if (expected.length === 0) {
                if (this.requireIdentity) {
                    this.cache = null
                    return yield* Effect.fail(
                        projectionReadError('node identity unavailable')
                    )
                }
            } else if (!expected.includes(projection.nodeId)) {
                this.cache = null
                return yield* Effect.fail(
                    projectionReadError(
                        'projection nodeId does not match this node identity'
                    )
                )
            }

            if (projection.generation < this.lastGeneration) {
                this.cache = null
                return yield* Effect.fail(
                    projectionReadError(
                        `projection generation ${String(projection.generation)} is lower than accepted generation ${String(this.lastGeneration)}`
                    )
                )
            }

            if (
                projection.v !== 3 &&
                this.app === undefined &&
                !this.warnedLegacy
            ) {
                this.warnedLegacy = true
                yield* this.warn(
                    'Node secrets projection is a legacy single-file projection; upgrade the agent to per-app v3 projections'
                )
            }

            const row = nodeConfigRowFromProjection(projection)
            this.lastGeneration = projection.generation
            this.seenProjection = true
            this.cache = {
                mtimeMs: stat.mtimeMs,
                ctimeMs: stat.ctimeMs,
                size: stat.size,
                ino: stat.ino,
                generation: projection.generation,
                projection,
                row,
            }
            return { kind: 'found', projection, row } as const
        })
    }

    private resolveIdentity(): Effect.Effect<NodeSecretsProjectionIdentity | null> {
        const resolve = this.identity
        if (resolve === undefined) return Effect.succeed(null)
        return Effect.promise(async () => {
            try {
                return (await resolve()) ?? null
            } catch {
                return null
            }
        })
    }
}
