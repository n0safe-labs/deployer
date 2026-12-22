/**
 * Pure helpers for Settings → Cluster: form parsing, spec summaries, refusal
 * extraction, join-code expiry framing and operator gating. No React, no IO;
 * the screen passes translated words in when it renders labels.
 */

export type ClusterDatabaseMode = 'managed' | 'external' | 'unknown'
export type ClusterJoinRoleCap = 'worker' | 'manager'
export type ClusterJoinCapabilityStatus =
    'issued' | 'used' | 'revoked' | 'expired'

export interface ClusterRolePolicy {
    allowManagerJoins: boolean
}

export interface ClusterSpec {
    clusterId: string
    name: string
    founderAddrs: string[]
    databaseMode: ClusterDatabaseMode
    dashboardEnabled: boolean
    rolePolicy: ClusterRolePolicy
}

export interface ClusterSpecRevision {
    clusterId: string
    revision: number
    spec: ClusterSpec
    specHash: string
    signedAt: string
    signature: string
}

export interface ClusterSetupReviseInput {
    clusterId?: string
    expectedRevision?: number
    name: string
    founderAddrs: string[]
    databaseMode: ClusterDatabaseMode
    dashboardEnabled: boolean
    rolePolicy: ClusterRolePolicy
}

export interface ClusterSetupIssueInput {
    roleCap: ClusterJoinRoleCap
    ttlMs?: number
}

export interface IssuedJoinCode {
    code: string
    jti: string
    clusterId: string
    specRevision: number
    roleCap: ClusterJoinRoleCap
    expiresAt: string
}

export interface JoinCodePreview {
    valid: boolean
    reasonCode: string | null
    preview: {
        clusterId: string
        clusterName: string
        specRevision: number
        founderAddrs: string[]
        roleCap: ClusterJoinRoleCap
        expiresAt: string
        databaseMode: ClusterDatabaseMode
        dashboardEnabled: boolean
    } | null
}

export interface JoinCodeCapabilitySummary {
    jti: string
    clusterId: string
    specRevision: number
    roleCap: ClusterJoinRoleCap
    status: ClusterJoinCapabilityStatus
    expiresAt: string
    usedAt: string | null
    usedByNodeId: string | null
    issuedBy: string
    createdAt: string
}

export const CLUSTER_JOIN_DEFAULT_TTL_MINUTES = 15
export const CLUSTER_JOIN_MAX_TTL_MINUTES = 60
export const CLUSTER_JOIN_DEFAULT_TTL_MS = 900_000
export const CLUSTER_JOIN_MAX_TTL_MS = 3_600_000

export interface ClusterSpecForm {
    name: string
    founderAddrsText: string
    databaseMode: ClusterDatabaseMode
    dashboardEnabled: boolean
    allowManagerJoins: boolean
}

export const EMPTY_CLUSTER_SPEC_FORM: ClusterSpecForm = {
    name: '',
    founderAddrsText: '',
    databaseMode: 'managed',
    dashboardEnabled: true,
    allowManagerJoins: true,
}

export interface ClusterSpecSummary {
    clusterId: string
    name: string
    revision: number
    founderAddrs: string[]
    databaseMode: ClusterDatabaseMode
    dashboardEnabled: boolean
    allowManagerJoins: boolean
    specHash: string
    signedAt: string
    signaturePresent: boolean
}

export type ClusterSetupFailureKind =
    'forbidden' | 'refused' | 'conflict' | 'error'

export interface ClusterSetupFailure {
    readonly kind: ClusterSetupFailureKind
    readonly status: number | null
    readonly code: string | null
    readonly dependency: string | null
    readonly reason: string | null
    readonly manualPath: string | null
    readonly currentRevision: number | null
    readonly message: string
}

/** Split comma- or newline-separated founder addresses into trimmed, non-empty values. */
export function parseFounderAddresses(text: string): string[] {
    return text
        .split(/[\n,]+/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

export function formatFounderAddresses(addresses: readonly string[]): string {
    return addresses.join('\n')
}

export function clusterSpecFormFrom(
    revision: ClusterSpecRevision
): ClusterSpecForm {
    return {
        name: revision.spec.name,
        founderAddrsText: formatFounderAddresses(revision.spec.founderAddrs),
        databaseMode: revision.spec.databaseMode,
        dashboardEnabled: revision.spec.dashboardEnabled,
        allowManagerJoins: revision.spec.rolePolicy.allowManagerJoins,
    }
}

/** Build the CAS revise request, or null when the local form is incomplete. */
export function buildReviseSpecInput(
    form: ClusterSpecForm,
    current: ClusterSpecRevision | null
): ClusterSetupReviseInput | null {
    const name = form.name.trim()
    const founderAddrs = parseFounderAddresses(form.founderAddrsText)
    if (name === '' || founderAddrs.length === 0) return null
    return {
        ...(current === null
            ? {}
            : {
                  clusterId: current.clusterId,
                  expectedRevision: current.revision,
              }),
        name,
        founderAddrs,
        databaseMode: form.databaseMode,
        dashboardEnabled: form.dashboardEnabled,
        rolePolicy: {
            allowManagerJoins: form.allowManagerJoins,
        },
    }
}

export function clusterSpecSummary(
    revision: ClusterSpecRevision
): ClusterSpecSummary {
    return {
        clusterId: revision.clusterId,
        name: revision.spec.name,
        revision: revision.revision,
        founderAddrs: [...revision.spec.founderAddrs],
        databaseMode: revision.spec.databaseMode,
        dashboardEnabled: revision.spec.dashboardEnabled,
        allowManagerJoins: revision.spec.rolePolicy.allowManagerJoins,
        specHash: revision.specHash,
        signedAt: revision.signedAt,
        signaturePresent: revision.signature.trim() !== '',
    }
}

export function roleCapLabel(
    roleCap: ClusterJoinRoleCap,
    labels: { readonly worker: string; readonly manager: string }
): string {
    return roleCap === 'manager' ? labels.manager : labels.worker
}

/** UTC timestamp for a join code's expiry; invalid input is shown verbatim. */
export function formatJoinCodeExpiry(expiresAt: string): string {
    const date = new Date(expiresAt)
    if (Number.isNaN(date.getTime())) return expiresAt
    return `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`
}

export function joinCodeRemainingMinutes(
    expiresAt: string,
    nowMs: number
): number | null {
    const at = Date.parse(expiresAt)
    if (Number.isNaN(at)) return null
    if (at <= nowMs) return 0
    return Math.ceil((at - nowMs) / 60_000)
}

export type ParsedJoinCodeTtl =
    | { readonly ok: true; readonly ttlMs: number | undefined }
    | { readonly ok: false }

/** Optional TTL in whole minutes; empty means the server's default. */
export function parseJoinCodeTtlMs(text: string): ParsedJoinCodeTtl {
    const trimmed = text.trim()
    if (trimmed === '') return { ok: true, ttlMs: undefined }
    const minutes = Number(trimmed)
    if (
        !Number.isInteger(minutes) ||
        minutes < 1 ||
        minutes > CLUSTER_JOIN_MAX_TTL_MINUTES
    ) {
        return { ok: false }
    }
    return { ok: true, ttlMs: minutes * 60_000 }
}

export function compareRevisions(
    a: Pick<ClusterSpecRevision, 'revision'>,
    b: Pick<ClusterSpecRevision, 'revision'>
): number {
    return a.revision - b.revision
}

export function sortRevisionsDescending(
    revisions: readonly ClusterSpecRevision[]
): ClusterSpecRevision[] {
    return [...revisions].sort((a, b) => compareRevisions(b, a))
}

export function isStaleRevision(
    expectedRevision: number,
    currentRevision: number | null | undefined
): boolean {
    return (
        typeof currentRevision === 'number' &&
        currentRevision !== expectedRevision
    )
}

export function canReviseSpec(canOperate: boolean): boolean {
    return canOperate
}

export function canIssueJoinCode(
    canOperate: boolean,
    roleCap: string
): boolean {
    return canOperate && (roleCap === 'worker' || roleCap === 'manager')
}

export function canPreviewJoinCode(code: string): boolean {
    return code.trim() !== ''
}

export function canRevokeJoinCode(canOperate: boolean, jti: string): boolean {
    return canOperate && jti.trim() !== ''
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number | null {
    const value = record?.[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) return parsed
    }
    return null
}

/**
 * Normalize an oRPC/network failure into the typed cluster setup pieces the
 * page renders: permission refusal, setup refusal payload, CAS conflict, or a
 * generic error. Never throws on hostile shapes.
 */
export function clusterSetupFailureOf(error: unknown): ClusterSetupFailure {
    const record = asRecord(error)
    const data = asRecord(record?.data)
    const dataStatus =
        numberField(data, 'status') ?? numberField(data, 'statusCode')
    const status = numberField(record, 'status') ?? dataStatus
    const outerCode = stringField(record, 'code')
    const payloadCode = stringField(data, 'code')
    const dependency = stringField(data, 'dependency')
    const reason = stringField(data, 'reason')
    const manualPath = stringField(data, 'manualPath')
    const currentRevision = numberField(data, 'currentRevision')
    const message =
        (typeof error === 'string' ? error.trim() : null) ??
        stringField(record, 'message') ??
        stringField(data, 'message') ??
        ''

    const forbidden =
        status === 403 ||
        outerCode === 'FORBIDDEN' ||
        payloadCode === 'FORBIDDEN'
    const conflict =
        outerCode === 'CLUSTER_SETUP_CONFLICT' ||
        status === 409 ||
        currentRevision !== null ||
        (payloadCode !== null && /conflict/i.test(payloadCode))
    const refused =
        outerCode === 'CLUSTER_SETUP_REFUSED' ||
        status === 424 ||
        dependency !== null ||
        manualPath !== null

    const kind: ClusterSetupFailureKind = forbidden
        ? 'forbidden'
        : conflict
          ? 'conflict'
          : refused
            ? 'refused'
            : 'error'

    return {
        kind,
        status,
        code: payloadCode ?? outerCode,
        dependency,
        reason,
        manualPath,
        currentRevision,
        message,
    }
}

export function isMissingSpecFailure(failure: ClusterSetupFailure): boolean {
    return failure.kind === 'refused' && failure.code === 'cluster_spec_missing'
}
