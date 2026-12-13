import { createHash } from 'crypto'

import { isRecord } from '@n0safe-labs/type-guards'

import type { DeploymentStatus } from '@deployer/contracts-entities'
import type {
    DeploymentManifestRefusalCode,
    DeploymentManifestScanVerdict,
    DeploymentManifestView,
    DeploymentPassport,
    DeploymentPassportStep,
} from '@deployer/runtime-contracts/modules/deployment/passport'

import { hashDeployableConfig } from '../deployment-request-resolution/deployment-request-resolution'

/**
 * C02 — the pure half of the sealed release manifest (DEPLOY-003/005/006).
 *
 * The repository writes one `deployment_manifests` row per attempt in the same
 * transaction as the deployment INSERT, and re-seals it (body + hash + extracted
 * columns) whenever a build merge changes the working copy. This module owns the
 * derivations and the verification, with no database or service collaborator, so a
 * replay/passport decision is the same answer everywhere.
 *
 * ── WHAT IS VERIFIED, AND WHY ──────────────────────────────────────────────
 * A replayed image must be the one the manifest describes. The integrity hash pins
 * the canonical JSON body, and the extracted columns (`plan_hash`, `actor_*`,
 * `runner_options`, `image_*`) must agree with that body and with the deployment
 * row. A disagreement is `manifest_tampered`; a manifest that names another
 * deployment/service is `manifest_foreign`. Verification NEVER rebuilds or repairs
 * a manifest.
 */

export const DEPLOYMENT_MANIFEST_SCAN_VERDICTS = [
    'passed',
    'blocked',
    'warning',
    'disabled',
    'error',
    'unknown',
] as const

function isManifestScanVerdict(
    value: unknown
): value is DeploymentManifestScanVerdict {
    return (
        typeof value === 'string' &&
        (DEPLOYMENT_MANIFEST_SCAN_VERDICTS as readonly string[]).includes(value)
    )
}

function sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

function numberText(value: unknown): string | null {
    return typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : null
}

/**
 * Stable JSON: object keys sorted recursively, array order preserved. The SAME
 * canonicalisation the release manifest already uses (`deployment-request-resolution`),
 * so a hash computed here matches one computed over the body elsewhere.
 */
export function canonicalManifestJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalManifestJson(entry ?? null)).join(',')}]`
    }
    if (isRecord(value)) {
        return `{${Object.keys(value)
            .sort()
            .filter((key) => value[key] !== undefined)
            .map(
                (key) =>
                    `${JSON.stringify(key)}:${canonicalManifestJson(value[key])}`
            )
            .join(',')}}`
    }
    return JSON.stringify(value ?? null)
}

/** The integrity hash sealed on every manifest row. */
export function hashSealedManifest(manifest: Record<string, unknown>): string {
    return sha256(canonicalManifestJson(manifest))
}

/** The deployment row fields the seal mirrors. Structural so the repository passes its own row. */
export type DeploymentManifestDeploymentRow = {
    id: string
    serviceId: string
    organizationId: string
    environment: string
    environmentId: string | null
    sourceType: string
    sourceConfig: Record<string, unknown> | null
    containerImage: string | null
    imageDigest: string | null
    metadata: Record<string, unknown> | null
    releaseManifest: Record<string, unknown> | null
}

/** The inserted shape (the repository adds the DB-generated id/timestamps). */
export type DeploymentManifestRecord = {
    deploymentId: string
    organizationId: string
    serviceId: string
    environment: string
    environmentId: string | null
    schemaVersion: number
    integrityHash: string
    planHash: string | null
    configHash: string | null
    sourceType: string
    sourceRef: string | null
    imageRef: string | null
    imageDigest: string | null
    scanVerdict: DeploymentManifestScanVerdict | null
    actorUserId: string | null
    actorSystem: string | null
    runnerOptions: Record<string, unknown> | null
    manifest: Record<string, unknown>
    sealedAt: Date
}

/** A stored manifest row, structurally compatible with the Drizzle select. */
export type DeploymentManifestRow = DeploymentManifestRecord & {
    id: string
    createdAt: Date
    updatedAt: Date
}

export type DeploymentManifestVerification =
    | { ok: true }
    | {
          ok: false
          code: DeploymentManifestRefusalCode
          reason: string
      }

/** `securityScan.status` when the deployment recorded one of the known verdicts. */
export function readManifestScanVerdict(
    metadata: unknown
): DeploymentManifestScanVerdict | null {
    if (!isRecord(metadata)) return null
    const scan = metadata.securityScan
    if (!isRecord(scan)) return null
    return isManifestScanVerdict(scan.status) ? scan.status : null
}

function runnerOptionsOf(
    manifest: Record<string, unknown>
): Record<string, unknown> | null {
    const plan = isRecord(manifest.plan) ? manifest.plan : null
    return plan !== null && isRecord(plan.runtimeRunnerOptions)
        ? plan.runtimeRunnerOptions
        : null
}

function sourceOf(
    manifest: Record<string, unknown>,
    deployment: DeploymentManifestDeploymentRow
): Record<string, unknown> | null {
    if (isRecord(manifest.source)) return manifest.source
    return isRecord(deployment.sourceConfig) ? deployment.sourceConfig : null
}

function imageRefOf(
    manifest: Record<string, unknown>,
    deployment: DeploymentManifestDeploymentRow
): string | null {
    const artifact = isRecord(manifest.artifact) ? manifest.artifact : null
    const customData =
        isRecord(manifest.source) && isRecord(manifest.source.customData)
            ? manifest.source.customData
            : null
    return (
        text(artifact?.image) ??
        text(customData?.containerImage) ??
        text(deployment.containerImage)
    )
}

function imageDigestOf(
    manifest: Record<string, unknown>,
    deployment: DeploymentManifestDeploymentRow
): string | null {
    const artifact = isRecord(manifest.artifact) ? manifest.artifact : null
    const customData =
        isRecord(manifest.source) && isRecord(manifest.source.customData)
            ? manifest.source.customData
            : null
    return (
        text(artifact?.digest) ??
        digestFromReference(text(artifact?.image)) ??
        digestFromReference(text(customData?.containerImage)) ??
        text(deployment.imageDigest)
    )
}

/** `repo/image@sha256:…` → `sha256:…`; a tag-only reference has no digest. */
function digestFromReference(reference: string | null): string | null {
    if (reference === null) return null
    const at = reference.lastIndexOf('@')
    return at > 0 ? reference.slice(at + 1) : null
}

/**
 * The ref a run actually built: a commit, an upload, a PR/MR, or a prebuilt image.
 * A manifest records it so the passport can name the source without a second read.
 */
export function manifestSourceRefOf(
    manifest: Record<string, unknown>,
    deployment: Pick<DeploymentManifestDeploymentRow, 'sourceConfig'> = {
        sourceConfig: null,
    }
): string | null {
    const source = isRecord(manifest.source)
        ? manifest.source
        : isRecord(deployment.sourceConfig)
          ? deployment.sourceConfig
          : null
    if (source === null) return null
    const customData = isRecord(source.customData) ? source.customData : null
    return (
        text(source.commitSha) ??
        text(source.uploadId) ??
        numberText(source.pullRequestNumber) ??
        numberText(source.mergeRequestIid) ??
        numberText(source.pullRequestId) ??
        text(customData?.containerImage)
    )
}

function configHashOf(manifest: Record<string, unknown>): string {
    const effectiveConfig = isRecord(manifest.effectiveConfig)
        ? manifest.effectiveConfig
        : {}
    const environmentVariables: Record<string, { hash: string }> = {}
    if (isRecord(manifest.environmentVariables)) {
        for (const [key, entry] of Object.entries(
            manifest.environmentVariables
        )) {
            if (isRecord(entry) && typeof entry.hash === 'string') {
                environmentVariables[key] = { hash: entry.hash }
            }
        }
    }
    return hashDeployableConfig({ effectiveConfig, environmentVariables })
}

/**
 * Build the row inserted beside the deployment. `manifest` defaults to the
 * deployment's `release_manifest` working copy; a merge passes the already-merged
 * body so the hash and extracted columns describe the row being written.
 */
export function buildDeploymentManifestRecord(input: {
    deployment: DeploymentManifestDeploymentRow
    manifest?: Record<string, unknown> | null
    sealedAt?: Date
}): DeploymentManifestRecord {
    const body =
        input.manifest ??
        (isRecord(input.deployment.releaseManifest)
            ? input.deployment.releaseManifest
            : {})
    const actor = isRecord(body.actor) ? body.actor : {}
    const schemaVersion =
        typeof body.schema === 'number' &&
        Number.isInteger(body.schema) &&
        body.schema > 0
            ? body.schema
            : 1

    return {
        deploymentId: input.deployment.id,
        organizationId: input.deployment.organizationId,
        serviceId: input.deployment.serviceId,
        environment: input.deployment.environment,
        environmentId: input.deployment.environmentId,
        schemaVersion,
        integrityHash: hashSealedManifest(body),
        planHash: text(body.planHash),
        configHash: configHashOf(body),
        sourceType:
            text(input.deployment.sourceType) ??
            text(isRecord(body.source) ? body.source.sourceType : null) ??
            'unknown',
        sourceRef: manifestSourceRefOf(body, input.deployment),
        imageRef: imageRefOf(body, input.deployment),
        imageDigest: imageDigestOf(body, input.deployment),
        scanVerdict: readManifestScanVerdict(input.deployment.metadata),
        actorUserId: text(actor.userId),
        actorSystem: text(actor.systemActor),
        runnerOptions: runnerOptionsOf(body),
        manifest: body,
        sealedAt: input.sealedAt ?? new Date(),
    }
}

function refusal(
    code: DeploymentManifestRefusalCode,
    detail: string
): DeploymentManifestVerification {
    return { ok: false, code, reason: `${code}: ${detail}` }
}

function sameJson(left: unknown, right: unknown): boolean {
    return canonicalManifestJson(left) === canonicalManifestJson(right)
}

/**
 * Verify a sealed row against the deployment it claims. Returns a typed refusal
 * instead of throwing: a replay turns it into a 409, the passport records it.
 */
export function verifyDeploymentManifest(
    row: DeploymentManifestRow,
    deployment: DeploymentManifestDeploymentRow
): DeploymentManifestVerification {
    if (!isRecord(row.manifest)) {
        return refusal(
            'manifest_tampered',
            `deployment '${row.deploymentId}' has a sealed manifest body that is not an object`
        )
    }
    const body = row.manifest

    if (hashSealedManifest(body) !== row.integrityHash) {
        return refusal(
            'manifest_tampered',
            `sealed manifest '${row.id}' does not match its integrity hash`
        )
    }

    if (
        text(body.deploymentId) !== row.deploymentId ||
        row.deploymentId !== deployment.id
    ) {
        return refusal(
            'manifest_foreign',
            `sealed manifest '${row.id}' belongs to deployment '${row.deploymentId}', not '${deployment.id}'`
        )
    }

    if (
        text(body.serviceId) !== row.serviceId ||
        row.serviceId !== deployment.serviceId
    ) {
        return refusal(
            'manifest_foreign',
            `sealed manifest '${row.id}' belongs to service '${row.serviceId}', not '${deployment.serviceId}'`
        )
    }

    if (text(body.planHash) !== row.planHash) {
        return refusal(
            'manifest_tampered',
            `sealed manifest '${row.id}' plan hash does not match its body`
        )
    }

    const actor = isRecord(body.actor) ? body.actor : {}
    if (
        text(actor.userId) !== row.actorUserId ||
        text(actor.systemActor) !== row.actorSystem
    ) {
        return refusal(
            'manifest_tampered',
            `sealed manifest '${row.id}' actor does not match its body`
        )
    }

    if (
        !sameJson(runnerOptionsOf(body), row.runnerOptions) ||
        !sameJson(
            runnerOptionsOf(body),
            runnerOptionsOf(deployment.releaseManifest ?? {})
        )
    ) {
        return refusal(
            'manifest_tampered',
            `sealed manifest '${row.id}' runner options do not match its body`
        )
    }

    const derivedImageRef = imageRefOf(body, deployment)
    if (row.imageRef !== derivedImageRef) {
        return refusal(
            'manifest_tampered',
            `sealed manifest '${row.id}' image reference does not match its body`
        )
    }

    const derivedImageDigest = imageDigestOf(body, deployment)
    if (
        row.imageDigest !== derivedImageDigest ||
        (text(deployment.imageDigest) !== null &&
            row.imageDigest !== text(deployment.imageDigest))
    ) {
        return refusal(
            'manifest_tampered',
            `sealed manifest '${row.id}' image digest does not match its body`
        )
    }

    if (
        row.environment !== deployment.environment ||
        row.environmentId !== (deployment.environmentId ?? null) ||
        row.sourceType !== (deployment.sourceType ?? 'unknown')
    ) {
        return refusal(
            'manifest_tampered',
            `sealed manifest '${row.id}' does not match the deployment row`
        )
    }

    if (
        !isRecord(deployment.releaseManifest) ||
        !sameJson(deployment.releaseManifest, body)
    ) {
        return refusal(
            'manifest_tampered',
            `deployment '${deployment.id}' working manifest does not match its sealed row`
        )
    }

    return { ok: true }
}

// ─── Passport assembly (C02) ────────────────────────────────────────────────

export type DeploymentPassportDeployment = {
    id: string
    serviceId: string
    /** The seal mirrors these, so verification needs the same identity fields. */
    organizationId: string
    environment: string
    environmentId: string | null
    sourceType: string
    sourceConfig: Record<string, unknown> | null
    status: DeploymentStatus
    triggeredBy: string | null
    metadata: Record<string, unknown> | null
    releaseManifest: Record<string, unknown> | null
    containerImage: string | null
    imageDigest: string | null
    buildStartedAt: string | null
    buildCompletedAt: string | null
    deployStartedAt: string | null
    deployCompletedAt: string | null
    errorMessage: string | null
    createdAt: string
    updatedAt: string
}

export type DeploymentPassportJob = {
    id: string
    status: string
    attempts: number
    workerId: string | null
    startedAt: string | null
    completedAt: string | null
    lastHeartbeatAt: string | null
    lastError: string | null
    createdAt: string
}

export type DeploymentPassportLog = {
    level: string
    message: string
    phase: string | null
    step: string | null
    timestamp: string
}

export type DeploymentPassportApproval = {
    status: 'pending' | 'approved' | 'rejected' | 'expired'
    requiredRole: string
    requiredApprovals: number
    requestedBy: string | null
    requestedBySystem: string | null
    decidedBy: string | null
    decidedAt: string | null
    expiresAt: string
    /** The request's own timestamp, so the step sits where the request happened. */
    createdAt?: string | null
}

export type DeploymentPassportVote = {
    userId: string
    decision: 'approved' | 'rejected' | 'break_glass'
    comment: string | null
    decidedAt: string
}

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function scanStepStatus(
    verdict: DeploymentManifestScanVerdict
): DeploymentPassportStep['status'] {
    switch (verdict) {
        case 'passed':
            return 'success'
        case 'blocked':
        case 'error':
            return 'error'
        case 'warning':
            return 'warning'
        case 'disabled':
        case 'unknown':
            return 'info'
    }
}

function logStepStatus(level: string): DeploymentPassportStep['status'] {
    if (level === 'error') return 'error'
    if (level === 'warn') return 'warning'
    return 'info'
}

function approvalStepStatus(
    status: DeploymentPassportApproval['status']
): DeploymentPassportStep['status'] {
    if (status === 'approved') return 'success'
    if (status === 'pending') return 'warning'
    return 'error'
}

/**
 * Assemble the audit passport from already-read rows. Pure and deterministic:
 * the timeline is sorted by timestamp, then kind/title, so two identical reads
 * of an unchanged attempt are byte-identical.
 */
export function buildDeploymentPassport(input: {
    deployment: DeploymentPassportDeployment
    manifest: DeploymentManifestRow | null
    jobs?: readonly DeploymentPassportJob[]
    approval?: DeploymentPassportApproval | null
    votes?: readonly DeploymentPassportVote[]
    logs?: readonly DeploymentPassportLog[]
    generatedAt?: Date
}): DeploymentPassport {
    const { deployment } = input
    const jobs = [...(input.jobs ?? [])].sort((left, right) =>
        left.createdAt.localeCompare(right.createdAt)
    )
    const steps: DeploymentPassportStep[] = []

    steps.push({
        at: deployment.createdAt,
        kind: 'created',
        title: 'Deployment created',
        detail: null,
        status: 'info',
    })

    for (const job of jobs) {
        steps.push({
            at: job.createdAt,
            kind: 'queued',
            title: 'Queue job queued',
            detail: `job ${job.id} (${job.status})`,
            status: 'info',
        })
        if (job.startedAt !== null) {
            steps.push({
                at: job.startedAt,
                kind: 'claimed',
                title: 'Queue job claimed',
                detail: job.workerId === null ? null : `worker ${job.workerId}`,
                status: 'info',
            })
        }
        if (job.lastHeartbeatAt !== null) {
            steps.push({
                at: job.lastHeartbeatAt,
                kind: 'heartbeat',
                title: 'Worker heartbeat',
                detail: job.lastError,
                status: job.lastError === null ? 'info' : 'warning',
            })
        }
    }

    if (input.approval) {
        steps.push({
            at:
                input.approval.createdAt ??
                input.approval.decidedAt ??
                input.approval.expiresAt,
            kind: 'approval',
            title: `Approval ${input.approval.status}`,
            detail: `${String(input.approval.requiredApprovals)} × ${input.approval.requiredRole}`,
            status: approvalStepStatus(input.approval.status),
        })
        for (const vote of input.votes ?? []) {
            steps.push({
                at: vote.decidedAt,
                kind: 'approval',
                title: `Approval vote: ${vote.decision}`,
                detail: vote.comment,
                status: vote.decision === 'rejected' ? 'error' : 'success',
            })
        }
    }

    if (deployment.buildStartedAt !== null) {
        steps.push({
            at: deployment.buildStartedAt,
            kind: 'build',
            title: 'Build started',
            detail: null,
            status: 'info',
        })
    }
    if (deployment.buildCompletedAt !== null) {
        steps.push({
            at: deployment.buildCompletedAt,
            kind: 'build',
            title: 'Build finished',
            detail: null,
            status: 'success',
        })
    }

    const scan = deployment.metadata?.securityScan
    if (isRecord(scan) && isManifestScanVerdict(scan.status)) {
        const scannedAt = text(scan.scannedAt) ?? deployment.updatedAt
        const findings =
            typeof scan.totalFindings === 'number'
                ? `${String(scan.totalFindings)} finding(s)`
                : null
        steps.push({
            at: scannedAt,
            kind: 'scan',
            title: `Security scan: ${scan.status}`,
            detail: text(scan.skipReason) ?? findings,
            status: scanStepStatus(scan.status),
        })
    }

    if (deployment.deployStartedAt !== null) {
        steps.push({
            at: deployment.deployStartedAt,
            kind: 'deploy',
            title: 'Deployment started',
            detail: null,
            status: 'info',
        })
    }
    if (deployment.deployCompletedAt !== null) {
        steps.push({
            at: deployment.deployCompletedAt,
            kind: 'deploy',
            title: 'Deployment finished',
            detail: deployment.errorMessage,
            status:
                deployment.status === 'success'
                    ? 'success'
                    : deployment.status === 'cancelled'
                      ? 'warning'
                      : 'error',
        })
    }

    for (const log of input.logs ?? []) {
        const label =
            log.phase !== null && log.step !== null
                ? `${log.phase} · ${log.step}`
                : (log.phase ?? log.step ?? 'deployment log')
        steps.push({
            at: log.timestamp,
            kind: 'step',
            title: label,
            detail: log.message,
            status: logStepStatus(log.level),
        })
    }

    const terminal =
        deployment.status === 'success' ||
        deployment.status === 'failed' ||
        deployment.status === 'cancelled'
    const completedAt =
        deployment.deployCompletedAt ??
        deployment.buildCompletedAt ??
        (terminal ? deployment.updatedAt : null)
    if (terminal) {
        steps.push({
            at: completedAt ?? deployment.updatedAt,
            kind: 'outcome',
            title: `Deployment ${deployment.status}`,
            detail: deployment.errorMessage,
            status:
                deployment.status === 'success'
                    ? 'success'
                    : deployment.status === 'cancelled'
                      ? 'warning'
                      : 'error',
        })
    }

    const verification =
        input.manifest === null
            ? null
            : verifyDeploymentManifest(input.manifest, deployment)

    const manifestBody = input.manifest?.manifest
    if (input.manifest === null) {
        steps.push({
            at: deployment.updatedAt,
            kind: 'manifest',
            title: 'Release manifest missing',
            detail: 'manifest_missing: this attempt has no sealed release manifest',
            status: 'warning',
        })
    } else if (verification !== null && !verification.ok) {
        steps.push({
            at: input.manifest.sealedAt.toISOString(),
            kind: 'manifest',
            title: 'Release manifest refused',
            detail: verification.reason,
            status: 'error',
        })
    } else {
        steps.push({
            at: input.manifest.sealedAt.toISOString(),
            kind: 'manifest',
            title: 'Release manifest sealed',
            detail: `integrity ${input.manifest.integrityHash.slice(0, 12)}`,
            status: 'success',
        })
    }

    steps.sort(
        (left, right) =>
            left.at.localeCompare(right.at) ||
            left.kind.localeCompare(right.kind) ||
            left.title.localeCompare(right.title) ||
            (left.detail ?? '').localeCompare(right.detail ?? '')
    )

    const body = isRecord(manifestBody)
        ? manifestBody
        : isRecord(deployment.releaseManifest)
          ? deployment.releaseManifest
          : null
    const bodyPlan = body !== null && isRecord(body.plan) ? body.plan : null
    const actor = body !== null && isRecord(body.actor) ? body.actor : null
    const replayOf =
        deployment.metadata?.replayOf === undefined
            ? null
            : text(deployment.metadata.replayOf)

    const manifestView: DeploymentManifestView | null =
        input.manifest !== null && verification?.ok === true
            ? {
                  id: input.manifest.id,
                  integrityHash: input.manifest.integrityHash,
                  verified: true,
                  schemaVersion: input.manifest.schemaVersion,
                  sealedAt: input.manifest.sealedAt.toISOString(),
                  imageRef: input.manifest.imageRef,
                  imageDigest: input.manifest.imageDigest,
                  sourceType: input.manifest.sourceType,
                  sourceRef: input.manifest.sourceRef,
                  configHash: input.manifest.configHash,
                  planHash: input.manifest.planHash,
                  scanVerdict: input.manifest.scanVerdict,
                  actor: {
                      userId: input.manifest.actorUserId,
                      systemActor: input.manifest.actorSystem,
                  },
                  runnerOptions: input.manifest.runnerOptions,
              }
            : null

    return {
        deploymentId: deployment.id,
        serviceId: deployment.serviceId,
        environment: deployment.environment,
        status: deployment.status,
        actor: {
            userId:
                actor !== null ? text(actor.userId) : deployment.triggeredBy,
            systemActor: actor !== null ? text(actor.systemActor) : null,
        },
        outcome: {
            status: deployment.status,
            startedAt: deployment.deployStartedAt,
            completedAt,
            errorMessage: deployment.errorMessage,
        },
        manifest: manifestView,
        manifestRefusal:
            verification !== null && !verification.ok
                ? { code: verification.code, reason: verification.reason }
                : input.manifest === null
                  ? {
                        code: 'manifest_missing',
                        reason: 'manifest_missing: this attempt has no sealed release manifest',
                    }
                  : null,
        plan:
            bodyPlan === null
                ? null
                : {
                      planHash:
                          text(bodyPlan.planHash) ??
                          text(body?.planHash) ??
                          input.manifest?.planHash ??
                          null,
                      builder: text(bodyPlan.builder),
                      runner: text(bodyPlan.runner),
                      runtimeRunnerOptions: isRecord(
                          bodyPlan.runtimeRunnerOptions
                      )
                          ? bodyPlan.runtimeRunnerOptions
                          : null,
                      securityScan: isRecord(bodyPlan.securityScan)
                          ? bodyPlan.securityScan
                          : null,
                  },
        approvals:
            input.approval === undefined || input.approval === null
                ? null
                : {
                      status: input.approval.status,
                      requiredRole: input.approval.requiredRole,
                      requiredApprovals: input.approval.requiredApprovals,
                      requestedBy: input.approval.requestedBy,
                      requestedBySystem: input.approval.requestedBySystem,
                      decidedBy: input.approval.decidedBy,
                      decidedAt: input.approval.decidedAt,
                      expiresAt: input.approval.expiresAt,
                      votes: [...(input.votes ?? [])],
                  },
        scan: isRecord(scan) ? scan : null,
        attempts: jobs.map((job) => ({
            attempt: job.attempts,
            status: job.status,
            workerId: job.workerId,
            startedAt: job.startedAt,
            completedAt: job.completedAt,
            error: job.lastError,
        })),
        steps,
        replayOfDeploymentId:
            replayOf !== null && UUID_PATTERN.test(replayOf) ? replayOf : null,
        generatedAt: (input.generatedAt ?? new Date()).toISOString(),
    }
}
