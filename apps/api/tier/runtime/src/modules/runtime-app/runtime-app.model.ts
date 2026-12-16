import { createHash } from 'node:crypto'

import {
    RUNTIME_SCOPE_CATALOGUE,
    RUNTIME_SERVED_FEATURES,
    domainAppPolicySchema,
    runtimeConfigSnapshotSchema,
    runtimeFlagEvaluationSchema,
    runtimeFlagSnapshotSchema,
    runtimeFeatureSchema,
    runtimeScopeSchema,
    type RuntimeConfigSnapshot,
    type RuntimeConfigWatchEvent,
    type RuntimeDeployment,
    type RuntimeFeature,
    type RuntimeFlagEvaluation,
    type RuntimeFlagEvaluateInput,
    type RuntimeFlagSnapshot,
    type RuntimeFlagSnapshotEntry,
    type RuntimeFlagWatchEvent,
    type RuntimeScope,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    evaluateFeatureFlag,
    type FeatureFlagCandidate,
    type FeatureFlagKind,
    type FeatureFlagRow,
    type FeatureFlagValue,
} from '@deployer/schema/global/platform/feature-flag'
import type { RuntimeCapabilityPolicyRow } from '@deployer/schema/global/runtime/capability-policy'

/** Secret-name policy shared with the project config snapshot redactor. */
export const SECRET_LIKE_KEY_PATTERN =
    /(secret|password|passwd|token|api[-_]?key|private[-_]?key|credential|webhook[-_]?url|authorization)/i

const REDACTED_KEY_PATTERN = /^(redacted|sealed)$/i
const ENV_MAP_KEY_PATTERN = /environmentvariables$/i
const ISO_DATETIME_PATTERN =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/

export type RuntimeAppNotFoundReason = string

/** Typed 404: the workload's own deployment/config/source does not exist. */
export class RuntimeAppNotFoundError extends Error {
    readonly reason: RuntimeAppNotFoundReason

    constructor(reason: string) {
        super(`Runtime app resource not found: ${reason}`)
        this.name = 'RuntimeAppNotFoundError'
        this.reason = reason
    }
}

/** Typed 400: an over-long or control-character flag subject was supplied. */
export class RuntimeAppInvalidSubjectError extends Error {
    readonly reason = 'invalid_subject'

    constructor() {
        super('Invalid flag subject identifier')
        this.name = 'RuntimeAppInvalidSubjectError'
    }
}

type UnknownRecord = Record<string, unknown>

export function isRecord(value: unknown): value is UnknownRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isSecretLikeKey(key: string): boolean {
    return SECRET_LIKE_KEY_PATTERN.test(key) || REDACTED_KEY_PATTERN.test(key)
}

function stableValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stableValue)
    if (isRecord(value)) {
        const out: UnknownRecord = {}
        for (const key of Object.keys(value).sort()) {
            const entry = value[key]
            if (entry !== undefined) out[key] = stableValue(entry)
        }
        return out
    }
    return value
}

/** Deterministic JSON for hashes and value comparison (object keys sorted). */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(stableValue(value)) ?? 'null'
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

function toIsoInstant(value: unknown): string | null {
    if (value instanceof Date) {
        return Number.isFinite(value.getTime()) ? value.toISOString() : null
    }
    if (typeof value === 'string') {
        const time = Date.parse(value)
        return Number.isFinite(time) ? new Date(time).toISOString() : null
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return new Date(value).toISOString()
    }
    return null
}

function manifestCreatedAt(value: unknown): string | null {
    if (typeof value !== 'string' || !ISO_DATETIME_PATTERN.test(value)) {
        return null
    }
    return toIsoInstant(value)
}

export type DeepRedactResult = {
    readonly value: unknown
    readonly redactedKeys: string[]
}

/**
 * Deep-copy a settings value while omitting every credential-shaped key and
 * recording its dotted path. Secret values never appear in the output or in
 * `redactedKeys` — only key names do.
 */
export function deepRedact(value: unknown, prefix = ''): DeepRedactResult {
    const redacted = new Set<string>()

    const walk = (entry: unknown, path: string): unknown => {
        if (Array.isArray(entry)) {
            return entry.map((item, index) =>
                walk(item, path === '' ? `[${index}]` : `${path}[${index}]`)
            )
        }
        if (!isRecord(entry)) return entry
        const out: UnknownRecord = {}
        for (const [key, child] of Object.entries(entry)) {
            if (child === undefined) continue
            const childPath = path === '' ? key : `${path}.${key}`
            if (isSecretLikeKey(key)) {
                redacted.add(childPath)
                continue
            }
            if (ENV_MAP_KEY_PATTERN.test(key) && isRecord(child)) {
                for (const envKey of Object.keys(child)) {
                    redacted.add(`${childPath}.${envKey}`)
                }
                continue
            }
            out[key] = walk(child, childPath)
        }
        return out
    }

    const result = walk(value, prefix)
    return { value: result, redactedKeys: [...redacted].sort() }
}

export type RuntimeAppManifestRecord = UnknownRecord

export type RuntimeAppDeploymentLike = {
    readonly id?: string
    readonly organizationId?: string
    readonly serviceId?: string
    readonly projectId?: string
    readonly environment?: string
    readonly environmentId?: string | null
    readonly releaseManifest?: RuntimeAppManifestRecord | null
    readonly containerImage?: string | null
    readonly imageDigest?: string | null
    readonly deployStartedAt?: Date | string | null
    readonly createdAt?: Date | string
    readonly updatedAt?: Date | string
}

export type RuntimeAppServiceLike = {
    readonly id?: string
    readonly organizationId?: string
    readonly projectId?: string
    readonly replicas?: number | null
}

export type EnvironmentValueRowInput = {
    readonly key: string
    readonly value: string
    readonly serviceId?: string | null
    readonly updatedAt?: Date | string
    readonly isSecret?: boolean
    readonly isPreview?: boolean
}

export type EnvironmentValuesInput =
    readonly EnvironmentValueRowInput[] | Readonly<Record<string, string>>

export type BuildConfigSnapshotInput = {
    readonly manifest: unknown
    readonly deployment: RuntimeAppDeploymentLike
    readonly environmentValues?: EnvironmentValuesInput | null
    readonly injectedEnv?: Readonly<Record<string, string>> | null
}

export type RuntimeInjectedEnvClaims = Pick<
    WorkloadAssertionClaims,
    'serviceId' | 'projectId' | 'environment'
>

/** The non-secret identity keys the runtime injects into its own environment. */
export function runtimeInjectedEnv(
    claims: RuntimeInjectedEnvClaims
): Record<string, string> {
    return {
        DEPLOYER_PLATFORM: 'deployer',
        DEPLOYER_RUNTIME_PROTOCOL: '1',
        DEPLOYER_SERVICE_ID: claims.serviceId,
        DEPLOYER_PROJECT_ID: claims.projectId,
        DEPLOYER_ENVIRONMENT: claims.environment,
    }
}

/**
 * Build the sanitized config snapshot for one deployment from its sealed
 * release manifest plus the non-secret environment rows. The ETag is a strong
 * quoted tag of the revision.
 */
export function buildConfigSnapshot(
    input: BuildConfigSnapshotInput
): RuntimeConfigSnapshot {
    const manifest = input.manifest
    if (!isRecord(manifest)) {
        throw new RuntimeAppNotFoundError('release_manifest_missing')
    }

    const deployment = isRecord(input.deployment)
        ? input.deployment
        : ({} as RuntimeAppDeploymentLike)

    const planHash = manifest.planHash
    const revision =
        typeof planHash === 'string' && planHash.trim().length > 0
            ? planHash
            : sha256Hex(canonicalJson(manifest))

    const updatedAt =
        manifestCreatedAt(manifest.createdAt) ??
        toIsoInstant(deployment.deployStartedAt) ??
        toIsoInstant(deployment.createdAt) ??
        new Date(0).toISOString()

    const settingsSource = isRecord(manifest.effectiveConfig)
        ? manifest.effectiveConfig
        : {}
    const redactedSettings = deepRedact(settingsSource)
    const settings = isRecord(redactedSettings.value)
        ? redactedSettings.value
        : {}
    const redacted = new Set<string>(redactedSettings.redactedKeys)

    const env: Record<string, string> = {}
    const putEnv = (key: string, value: string): void => {
        if (isSecretLikeKey(key)) {
            redacted.add(key)
            delete env[key]
            return
        }
        env[key] = value
    }

    const defaults: Record<string, string> = {
        DEPLOYER_PLATFORM: 'deployer',
        DEPLOYER_RUNTIME_PROTOCOL: '1',
    }
    if (
        typeof deployment.serviceId === 'string' &&
        deployment.serviceId !== ''
    ) {
        defaults.DEPLOYER_SERVICE_ID = deployment.serviceId
    }
    if (
        typeof deployment.projectId === 'string' &&
        deployment.projectId !== ''
    ) {
        defaults.DEPLOYER_PROJECT_ID = deployment.projectId
    }
    if (
        typeof deployment.environment === 'string' &&
        deployment.environment !== ''
    ) {
        defaults.DEPLOYER_ENVIRONMENT = deployment.environment
    }
    for (const [key, value] of Object.entries(defaults)) putEnv(key, value)

    if (isRecord(input.injectedEnv)) {
        for (const [key, value] of Object.entries(input.injectedEnv)) {
            if (typeof value === 'string') putEnv(key, value)
        }
    }

    const applyRow = (row: EnvironmentValueRowInput): void => {
        if (typeof row?.key !== 'string') return
        if (row.isPreview === true) return
        if (row.isSecret === true || isSecretLikeKey(row.key)) {
            redacted.add(row.key)
            delete env[row.key]
            return
        }
        if (typeof row.value === 'string') putEnv(row.key, row.value)
    }

    const environmentRows: EnvironmentValueRowInput[] = Array.isArray(
        input.environmentValues
    )
        ? input.environmentValues
        : isRecord(input.environmentValues)
          ? Object.entries(input.environmentValues).map(([key, value]) => ({
                key,
                value: typeof value === 'string' ? value : String(value ?? ''),
                serviceId: null,
            }))
          : []

    // Environment layer first, then service-scoped rows so the service wins.
    for (const row of environmentRows) {
        if (row.serviceId === null || row.serviceId === undefined) applyRow(row)
    }
    for (const row of environmentRows) {
        if (row.serviceId !== null && row.serviceId !== undefined) applyRow(row)
    }

    if (isRecord(manifest.environmentVariables)) {
        for (const key of Object.keys(manifest.environmentVariables)) {
            if (isSecretLikeKey(key)) {
                redacted.add(key)
                delete env[key]
                continue
            }
            if (!Object.hasOwn(env, key)) redacted.add(key)
        }
    }

    const sortedEnv = Object.fromEntries(
        Object.keys(env)
            .sort()
            .map((key) => [key, env[key] as string])
    )

    return runtimeConfigSnapshotSchema.parse({
        revision,
        etag: `"${revision}"`,
        updatedAt,
        env: sortedEnv,
        settings,
        redactedKeys: [...redacted].sort(),
    })
}

export type BuildDeploymentMetadataInput = {
    readonly claims: WorkloadAssertionClaims
    readonly deployment: RuntimeAppDeploymentLike | null | undefined
    readonly service: RuntimeAppServiceLike | null | undefined
    readonly manifest?: unknown
}

/** Owner-verified deployment metadata for `GET /v1/meta/deployment`. */
export function buildDeploymentMetadata(
    input: BuildDeploymentMetadataInput
): RuntimeDeployment {
    const { claims, deployment, service } = input
    if (!isRecord(deployment) || !isRecord(service)) {
        throw new RuntimeAppNotFoundError('deployment_not_found')
    }

    const foreign =
        deployment.organizationId !== claims.organizationId ||
        deployment.serviceId !== claims.serviceId ||
        service.projectId !== claims.projectId ||
        (typeof service.organizationId === 'string' &&
            service.organizationId !== claims.organizationId) ||
        (deployment.environmentId !== undefined &&
            deployment.environmentId !== null &&
            deployment.environmentId !== claims.environmentId)
    if (foreign) {
        throw new RuntimeAppNotFoundError('deployment_foreign')
    }

    const manifestSource = Object.hasOwn(input, 'manifest')
        ? input.manifest
        : deployment.releaseManifest
    const manifest = isRecord(manifestSource) ? manifestSource : null

    const planHash = manifest?.planHash
    const release =
        typeof planHash === 'string' && planHash.trim().length > 0
            ? planHash
            : null

    const image =
        typeof deployment.containerImage === 'string'
            ? deployment.containerImage
            : null

    const plan =
        manifest !== null && isRecord(manifest.plan) ? manifest.plan : null
    const runnerOptions = isRecord(plan?.runtimeRunnerOptions)
        ? plan.runtimeRunnerOptions
        : null
    const nonNegativeInteger = (value: unknown): number | null =>
        typeof value === 'number' && Number.isFinite(value) && value >= 0
            ? Math.trunc(value)
            : null
    const replicas =
        nonNegativeInteger(runnerOptions?.replicas) ??
        nonNegativeInteger(service.replicas)

    const environment =
        typeof deployment.environment === 'string' &&
        deployment.environment.length > 0
            ? deployment.environment
            : claims.environment

    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment,
        deploymentId: claims.deploymentId,
        serviceId: claims.serviceId,
        node: claims.node,
        release,
        image,
        replicas,
        startedAt: toIsoInstant(deployment.deployStartedAt),
    }
}

export type RuntimeFlagRowInput = Omit<
    FeatureFlagRow,
    'updatedAt' | 'createdAt'
> & {
    readonly updatedAt: Date | string
    readonly createdAt?: Date | string
}

function rowAppliesToClaims(
    row: RuntimeFlagRowInput,
    claims: WorkloadAssertionClaims
): boolean {
    if (
        row.organizationId !== undefined &&
        row.organizationId !== claims.organizationId
    ) {
        return false
    }
    switch (row.scopeKind) {
        case 'platform':
            return true
        case 'project':
            return row.projectId === claims.projectId
        case 'environment':
            return row.environmentId === claims.environmentId
        case 'service':
            return row.serviceId === claims.serviceId
        default:
            return false
    }
}

function scopeRefOf(row: RuntimeFlagRowInput): string {
    if (typeof row.scopeRef === 'string' && row.scopeRef.length > 0) {
        return row.scopeRef
    }
    switch (row.scopeKind) {
        case 'platform':
            return 'platform'
        case 'project':
            return row.projectId ?? ''
        case 'environment':
            return row.environmentId ?? ''
        case 'service':
            return row.serviceId ?? ''
    }
}

/** Normalize one persisted flag row into the contract snapshot/evaluator shape. */
export function toFeatureFlagCandidate(
    row: RuntimeFlagRowInput
): FeatureFlagCandidate {
    return {
        id: row.id,
        key: row.key,
        kind: row.kind as FeatureFlagKind,
        value: row.value as FeatureFlagValue,
        enabled: row.enabled,
        scopeKind: row.scopeKind,
        scopeRef: scopeRefOf(row),
        projectId: row.projectId ?? null,
        environmentId: row.environmentId ?? null,
        serviceId: row.serviceId ?? null,
        priority: row.priority,
        rolloutPercentage: row.rolloutPercentage,
        updatedAt: toIsoInstant(row.updatedAt) ?? new Date(0).toISOString(),
    }
}

function toFlagSnapshotEntry(
    row: RuntimeFlagRowInput
): RuntimeFlagSnapshotEntry {
    return {
        id: row.id,
        key: row.key,
        name: row.name ?? row.key,
        description: row.description ?? '',
        kind: row.kind as RuntimeFlagSnapshotEntry['kind'],
        value: row.value as RuntimeFlagSnapshotEntry['value'],
        enabled: row.enabled,
        scopeKind: row.scopeKind,
        scopeRef: scopeRefOf(row),
        projectId: row.projectId ?? null,
        environmentId: row.environmentId ?? null,
        serviceId: row.serviceId ?? null,
        priority: row.priority,
        rolloutPercentage: row.rolloutPercentage,
        rowVersion: row.rowVersion,
        updatedAt: toIsoInstant(row.updatedAt) ?? new Date(0).toISOString(),
    }
}

function compareStrings(left: string, right: string): number {
    if (left === right) return 0
    return left < right ? -1 : 1
}

export type BuildFlagsSnapshotInput = {
    readonly claims: WorkloadAssertionClaims
    readonly rows: readonly RuntimeFlagRowInput[]
    readonly subjectId?: string | null
    readonly now?: Date | string | number
}

/** Versioned, actor-free flag snapshot for one workload/subject. */
export function buildFlagsSnapshot(
    input: BuildFlagsSnapshotInput
): RuntimeFlagSnapshot {
    const subjectId = normalizeFlagSubject(input.subjectId)
    const entries = input.rows
        .filter((row) => rowAppliesToClaims(row, input.claims))
        .map(toFlagSnapshotEntry)
        .sort(
            (left, right) =>
                compareStrings(left.key, right.key) ||
                compareStrings(left.scopeKind, right.scopeKind) ||
                left.priority - right.priority ||
                compareStrings(left.id, right.id)
        )

    const version = sha256Hex(canonicalJson(entries))
    const generatedAt =
        toIsoInstant(input.now) ??
        (input.now === undefined
            ? new Date().toISOString()
            : new Date(0).toISOString())

    return runtimeFlagSnapshotSchema.parse({
        version,
        etag: version,
        generatedAt,
        subjectId,
        flags: entries,
    })
}

export type EvaluateFlagsInput = {
    readonly claims: WorkloadAssertionClaims
    readonly rows: readonly RuntimeFlagRowInput[]
    readonly input: Pick<
        RuntimeFlagEvaluateInput,
        'key' | 'fallback' | 'subjectId'
    >
    readonly headerSubject?: string | null
}

/** Evaluate one flag with the pure platform evaluator, using workload context. */
export function evaluateFlags(
    input: EvaluateFlagsInput
): RuntimeFlagEvaluation {
    const rawSubject = input.input.subjectId ?? input.headerSubject ?? undefined
    const subject = normalizeFlagSubject(rawSubject)
    const candidates = input.rows
        .filter((row) => rowAppliesToClaims(row, input.claims))
        .map(toFeatureFlagCandidate)
    const context = {
        organizationId: input.claims.organizationId,
        projectId: input.claims.projectId,
        environmentId: input.claims.environmentId,
        serviceId: input.claims.serviceId,
        ...(subject === null ? {} : { subjectId: subject }),
    }
    const evaluation = evaluateFeatureFlag(
        candidates,
        context,
        input.input.fallback as FeatureFlagValue,
        input.input.key
    )
    return runtimeFlagEvaluationSchema.parse(evaluation)
}

export type RuntimeCapabilityPolicyRowInput = Pick<
    RuntimeCapabilityPolicyRow,
    | 'organizationId'
    | 'scopeKind'
    | 'scopeRef'
    | 'projectId'
    | 'deploymentId'
    | 'allowedFeatures'
    | 'deniedProcedures'
    | 'allowedScopes'
    | 'revision'
> &
    Partial<RuntimeCapabilityPolicyRow>

function validFeatures(values: readonly unknown[]): RuntimeFeature[] {
    const out: RuntimeFeature[] = []
    for (const value of values) {
        if (typeof value !== 'string') continue
        const parsed = runtimeFeatureSchema.safeParse(value)
        if (parsed.success && !out.includes(parsed.data)) out.push(parsed.data)
    }
    return out
}

function validScopes(values: readonly unknown[]): RuntimeScope[] {
    const out: RuntimeScope[] = []
    for (const value of values) {
        if (typeof value !== 'string') continue
        const parsed = runtimeScopeSchema.safeParse(value)
        if (parsed.success && !out.includes(parsed.data)) out.push(parsed.data)
    }
    return out
}

function validProcedures(values: readonly unknown[]): string[] {
    return values.filter(
        (value): value is string =>
            typeof value === 'string' && value.trim().length > 0
    )
}

export type EffectivePolicyInput = {
    readonly claims: WorkloadAssertionClaims
    readonly rows: readonly RuntimeCapabilityPolicyRowInput[]
}

/** Effective policy precedence: deployment > project > organization. */
export function effectivePolicy(
    input: EffectivePolicyInput
): ReturnType<typeof domainAppPolicySchema.parse> {
    const { claims } = input
    const orgRows = input.rows.filter(
        (row) =>
            row.organizationId === undefined ||
            row.organizationId === claims.organizationId
    )
    const pickHighest = (
        predicate: (row: RuntimeCapabilityPolicyRowInput) => boolean
    ): RuntimeCapabilityPolicyRowInput | undefined =>
        orgRows
            .filter(predicate)
            .sort(
                (left, right) =>
                    (Number.isInteger(right.revision) ? right.revision : 1) -
                    (Number.isInteger(left.revision) ? left.revision : 1)
            )[0]

    const deploymentRow = pickHighest(
        (row) =>
            row.scopeKind === 'deployment' &&
            (row.deploymentId === claims.deploymentId ||
                (row.deploymentId == null &&
                    row.scopeRef === claims.deploymentId))
    )
    const projectRow = pickHighest(
        (row) =>
            row.scopeKind === 'project' &&
            (row.projectId === claims.projectId ||
                (row.projectId == null && row.scopeRef === claims.projectId))
    )
    const organizationRow = pickHighest(
        (row) =>
            row.scopeKind === 'organization' &&
            row.scopeRef === claims.organizationId
    )
    const selected = deploymentRow ?? projectRow ?? organizationRow

    if (selected === undefined) {
        return domainAppPolicySchema.parse({
            organizationId: claims.organizationId,
            scopeKind: 'organization',
            scopeRef: claims.organizationId,
            allowedFeatures: [...RUNTIME_SERVED_FEATURES],
            deniedProcedures: [],
            allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
            revision: 1,
        })
    }

    return domainAppPolicySchema.parse({
        organizationId: claims.organizationId,
        scopeKind: selected.scopeKind,
        scopeRef:
            typeof selected.scopeRef === 'string' &&
            selected.scopeRef.length > 0
                ? selected.scopeRef
                : selected.scopeKind === 'deployment'
                  ? claims.deploymentId
                  : selected.scopeKind === 'project'
                    ? claims.projectId
                    : claims.organizationId,
        allowedFeatures: validFeatures(
            Array.isArray(selected.allowedFeatures)
                ? selected.allowedFeatures
                : []
        ),
        deniedProcedures: validProcedures(
            Array.isArray(selected.deniedProcedures)
                ? selected.deniedProcedures
                : []
        ),
        allowedScopes: validScopes(
            Array.isArray(selected.allowedScopes) ? selected.allowedScopes : []
        ),
        revision: Math.max(
            1,
            Number.isInteger(selected.revision) ? selected.revision : 1
        ),
    })
}

export type ConfigDiffInput = {
    readonly env: Readonly<Record<string, string>>
    readonly settings: Readonly<Record<string, unknown>>
    readonly redactedKeys: readonly string[]
}

type ConfigWatchLike = Pick<
    RuntimeConfigSnapshot | RuntimeConfigWatchEvent,
    'env' | 'settings' | 'redactedKeys'
>

function flattenSettings(value: unknown, prefix = ''): Map<string, unknown> {
    const leaves = new Map<string, unknown>()
    const walk = (entry: unknown, path: string): void => {
        if (Array.isArray(entry)) {
            if (path !== '') leaves.set(path, entry)
            return
        }
        if (isRecord(entry)) {
            const keys = Object.keys(entry).filter(
                (key) => entry[key] !== undefined
            )
            if (keys.length === 0) {
                if (path !== '') leaves.set(path, {})
                return
            }
            for (const key of keys) {
                walk(entry[key], path === '' ? key : `${path}.${key}`)
            }
            return
        }
        if (path !== '') leaves.set(path, entry)
    }
    walk(value, prefix)
    return leaves
}

function settingLeafKeys(
    settings: Readonly<Record<string, unknown>>
): string[] {
    return [...flattenSettings(settings).keys()]
}

/** Sorted config keys whose values, presence or redaction changed. */
export function diffConfigKeys(
    previous: ConfigWatchLike,
    next: ConfigWatchLike
): string[] {
    const changed = new Set<string>()
    const previousEnv = previous.env ?? {}
    const nextEnv = next.env ?? {}
    for (const key of new Set([
        ...Object.keys(previousEnv),
        ...Object.keys(nextEnv),
    ])) {
        if (
            !Object.hasOwn(previousEnv, key) ||
            !Object.hasOwn(nextEnv, key) ||
            previousEnv[key] !== nextEnv[key]
        ) {
            changed.add(key)
        }
    }

    const previousSettings = flattenSettings(previous.settings ?? {})
    const nextSettings = flattenSettings(next.settings ?? {})
    for (const path of new Set([
        ...previousSettings.keys(),
        ...nextSettings.keys(),
    ])) {
        if (
            !previousSettings.has(path) ||
            !nextSettings.has(path) ||
            canonicalJson(previousSettings.get(path)) !==
                canonicalJson(nextSettings.get(path))
        ) {
            changed.add(path)
        }
    }

    const previousRedacted = new Set(previous.redactedKeys ?? [])
    const nextRedacted = new Set(next.redactedKeys ?? [])
    for (const key of new Set([...previousRedacted, ...nextRedacted])) {
        if (
            previousRedacted.has(key) !== nextRedacted.has(key) ||
            (previousRedacted.has(key) && !nextRedacted.has(key))
        ) {
            changed.add(key)
        }
    }
    return [...changed].sort()
}

/** Changed keys for the initial config event: env keys + setting leaf paths. */
export function initialConfigChangedKeys(
    snapshot: Pick<RuntimeConfigSnapshot, 'env' | 'settings'>
): string[] {
    return [
        ...new Set([
            ...Object.keys(snapshot.env ?? {}),
            ...settingLeafKeys(snapshot.settings ?? {}),
        ]),
    ].sort()
}

function flagKeySignature(
    entries: readonly RuntimeFlagSnapshotEntry[]
): string {
    return canonicalJson(
        entries.map((entry) => canonicalJson(entry)).sort(compareStrings)
    )
}

/** Sorted flag keys whose entry set changed, was added, or was removed. */
export function diffFlagKeys(
    previous: Pick<RuntimeFlagSnapshot | RuntimeFlagWatchEvent, 'flags'>,
    next: Pick<RuntimeFlagSnapshot | RuntimeFlagWatchEvent, 'flags'>
): string[] {
    const byKey = (
        flags: readonly RuntimeFlagSnapshotEntry[]
    ): Map<string, RuntimeFlagSnapshotEntry[]> => {
        const map = new Map<string, RuntimeFlagSnapshotEntry[]>()
        for (const flag of flags ?? []) {
            const list = map.get(flag.key)
            if (list === undefined) map.set(flag.key, [flag])
            else list.push(flag)
        }
        return map
    }
    const left = byKey(previous.flags ?? [])
    const right = byKey(next.flags ?? [])
    const changed: string[] = []
    for (const key of new Set([...left.keys(), ...right.keys()])) {
        const leftEntries = left.get(key)
        const rightEntries = right.get(key)
        if (
            leftEntries === undefined ||
            rightEntries === undefined ||
            flagKeySignature(leftEntries) !== flagKeySignature(rightEntries)
        ) {
            changed.push(key)
        }
    }
    return changed.sort(compareStrings)
}

/**
 * Normalize a flag subject: trim, empty means no subject, and reject control
 * characters or values over 200 characters.
 */
export function normalizeFlagSubject(
    raw: string | null | undefined
): string | null {
    if (raw === null || raw === undefined) return null
    if (typeof raw !== 'string') throw new RuntimeAppInvalidSubjectError()
    if (CONTROL_CHAR_PATTERN.test(raw))
        throw new RuntimeAppInvalidSubjectError()
    const trimmed = raw.trim()
    if (trimmed.length === 0) return null
    if (trimmed.length > 200) throw new RuntimeAppInvalidSubjectError()
    return trimmed
}
