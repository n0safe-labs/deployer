/**
 * Deployment queue policy (DEPLOY-020/021): error classification, the base retry policies and the
 * build/deploy timeouts.
 *
 * ── WHY CODES, NOT CLASS LISTS ──────────────────────────────────────────────
 * A durable queue retries by looking at the failure, and a class list misses every error that is
 * raised by another package (a Nest `BadRequestException`, a node system error, a domain error with
 * its own `kind`). The stable fact is the CODE, so this file reads `code`/`kind`/`_tag` and answers
 * one question: may this work ever succeed again?
 *
 * The policy is a plain value: the queue worker and `deployment.service` both read it, so a retry
 * budget cannot drift between the two.
 */

import { isDomainError } from '@n0safe-labs/effect-core'

import type { DeploymentRetryPolicy } from '@deployer/contracts-entities'

/** A deterministic failure: running the same plan again produces the same error. */
const PERMANENT_ERROR_CODES: ReadonlySet<string> = new Set([
    'VALIDATION_ERROR',
    'BAD_REQUEST',
    'NOT_FOUND',
    'CONFLICT',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'NOT_IMPLEMENTED',
])

/** An infrastructure failure: a later attempt may succeed. */
const TRANSIENT_ERROR_CODES: ReadonlySet<string> = new Set([
    'TIMEOUT',
    'SERVICE_UNAVAILABLE',
    'INTERNAL_ERROR',
    'NETWORK',
    'RATE_LIMIT',
    'ECONNRESET',
    'ECONNREFUSED',
    'ETIMEDOUT',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
])

/** The `kind` a `domainError` class carries, as the error code the policy knows. */
const CODE_FOR_DOMAIN_KIND: Readonly<Record<string, string>> = {
    validation: 'VALIDATION_ERROR',
    not_found: 'NOT_FOUND',
    conflict: 'CONFLICT',
    unauthorized: 'UNAUTHORIZED',
    forbidden: 'FORBIDDEN',
    dependency_missing: 'SERVICE_UNAVAILABLE',
    bad_gateway: 'SERVICE_UNAVAILABLE',
}

export type DeploymentFailure = {
    /** The stable code the policy matched, or null when the error carries none. */
    readonly code: string | null
    /** False only for a deterministic failure: the queue dead-letters it instead of rebuilding. */
    readonly retryable: boolean
}

const stringCodeOf = (error: unknown): string | null =>
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
        ? (error as { code: string }).code
        : null

/**
 * The code an error carries, from the most specific source to the least: a domain error's `kind`,
 * an `AppError`/system `code`, then a tagged error's `_tag` (`DeploymentTimeout` -> `TIMEOUT`).
 */
export function deploymentErrorCode(error: unknown): string | null {
    if (isDomainError(error)) {
        const mapped = CODE_FOR_DOMAIN_KIND[error.kind]
        if (mapped !== undefined) return mapped
    }
    const code = stringCodeOf(error)
    if (code !== null) return code
    if (
        typeof error === 'object' &&
        error !== null &&
        '_tag' in error &&
        typeof error._tag === 'string'
    ) {
        const tag = (error as { _tag: string })._tag
        if (tag === 'DeploymentTimeout') return 'TIMEOUT'
    }
    return null
}

/**
 * Permanent vs transient for one failure, under one policy.
 *
 * Policy codes win over the built-in table, so an operator can declare a vendor error retryable (or
 * a known-deterministic one permanent) without touching this file. An error with no code stays
 * retryable: the queue has always retried unknown failures, and a build tool that dies without a
 * code is usually a flake.
 */
export function classifyDeploymentFailure(
    error: unknown,
    policy: DeploymentRetryPolicy = DEPLOYMENT_RETRY_POLICIES[0]
): DeploymentFailure {
    const code = deploymentErrorCode(error)
    if (code === null) return { code: null, retryable: true }
    if (policy.nonRetryableErrorCodes.includes(code))
        return { code, retryable: false }
    if (policy.retryableErrorCodes.includes(code))
        return { code, retryable: true }
    if (PERMANENT_ERROR_CODES.has(code)) return { code, retryable: false }
    if (TRANSIENT_ERROR_CODES.has(code)) return { code, retryable: true }
    return { code, retryable: true }
}

/**
 * How long the queue waits before the attempt AFTER `attempt` (`1` = the first retry).
 *
 * `attempt` is the number of attempts already spent, so `attempt = 1` is the first backoff. The
 * delay is capped at `maxBackoffMs`; a jitter is applied symmetrically so a fleet that failed
 * together does not retry together.
 */
export function retryDelayMs(
    policy: DeploymentRetryPolicy,
    attempt: number,
    random: () => number = Math.random
): number {
    const exponent = Math.max(0, attempt - 1)
    const raw =
        policy.strategy === 'fixed'
            ? policy.initialBackoffMs
            : policy.strategy === 'linear'
              ? policy.initialBackoffMs * Math.max(1, attempt)
              : policy.initialBackoffMs * Math.pow(policy.multiplier, exponent)
    const capped = Math.min(Math.max(0, raw), policy.maxBackoffMs)
    const spread = capped * policy.jitterRatio
    if (spread <= 0) return Math.round(capped)
    const jittered = capped + (random() * 2 - 1) * spread
    return Math.round(Math.min(policy.maxBackoffMs, Math.max(0, jittered)))
}

/** The base retry policies: the one source `deployment.service` serves and the queue applies. */
export const DEPLOYMENT_RETRY_POLICIES: readonly [
    DeploymentRetryPolicy,
    ...DeploymentRetryPolicy[],
] = [
    {
        id: 'deploy-default',
        label: 'Default deploy execution retry',
        jobType: 'deploy',
        taskType: 'execute',
        maxAttempts: 5,
        strategy: 'exponential_jitter',
        initialBackoffMs: 1_000,
        maxBackoffMs: 60_000,
        multiplier: 2,
        jitterRatio: 0.2,
        retryableErrorCodes: ['NETWORK', 'TIMEOUT', 'RATE_LIMIT'],
        nonRetryableErrorCodes: ['VALIDATION', 'PERMISSION_DENIED'],
        enabled: true,
        metadata: null,
    },
    {
        id: 'health-check-monitor',
        label: 'Health check monitor retry',
        nodeType: 'health',
        taskType: 'monitor',
        maxAttempts: 6,
        strategy: 'linear',
        initialBackoffMs: 2_000,
        maxBackoffMs: 20_000,
        multiplier: 1,
        jitterRatio: 0,
        retryableErrorCodes: ['HEALTH_UNSTABLE', 'HEALTH_TIMEOUT'],
        nonRetryableErrorCodes: ['IMAGE_MISSING'],
        enabled: true,
        metadata: null,
    },
] as const

/**
 * The policy a queue job of `jobType` runs under.
 *
 * Only a policy that names the job type may match: every policy without a `jobType` (the health
 * monitor) would otherwise answer an unknown/undefined job type. A job type the catalog does not
 * name falls back to the deploy family's default, which is the policy the queue has always applied.
 */
export function resolveDeploymentRetryPolicyFrom(
    policies: readonly DeploymentRetryPolicy[],
    jobType: string | undefined
): DeploymentRetryPolicy {
    const matched =
        jobType === undefined
            ? undefined
            : policies.find(
                  (policy) => policy.enabled && policy.jobType === jobType
              )
    const fallback =
        policies.find(
            (policy) => policy.enabled && policy.jobType === 'deploy'
        ) ?? DEPLOYMENT_RETRY_POLICIES[0]
    return matched ?? fallback
}

export function deploymentRetryPolicyFor(
    jobType: string | undefined
): DeploymentRetryPolicy {
    return resolveDeploymentRetryPolicyFrom(DEPLOYMENT_RETRY_POLICIES, jobType)
}

export type ReleaseConcurrency = 'allow' | 'queue' | 'cancel'

/**
 * The release policy's mirrored concurrency setting (`releases.concurrency`).
 * An unreadable or absent value keeps the historical queue-one-at-a-time rule.
 */
export function resolveReleaseConcurrency(
    settings: Readonly<Record<string, unknown>> | null | undefined
): ReleaseConcurrency {
    const value = settings?.['releases.concurrency']
    return value === 'allow' || value === 'cancel' ? value : 'queue'
}

/** Matches the project setting's own default (10 minutes) when the row carries none. */
export const DEFAULT_DEPLOY_TIMEOUT_MS = 10 * 60_000

const positiveMs = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
        ? Math.round(value)
        : null

/**
 * The deploy timeout a deployment runs with, resolved at TRIGGER time and carried in the job payload
 * so the executor bounds the number the operator saved — a setting read only at execution time would
 * change under a queued job.
 *
 * `deploymentTimeout` (seconds, project settings) is the whole deploy phase. The build has its own
 * bound in the artifact builder (`DEPLOYER_BUILD_TIMEOUT_MS`).
 */
export function resolveDeployTimeoutMs(
    projectSettings: Record<string, unknown> | null | undefined
): number {
    // The saved setting is in SECONDS; the job payload carries milliseconds.
    const deploySeconds = positiveMs(projectSettings?.deploymentTimeout)
    return deploySeconds === null
        ? DEFAULT_DEPLOY_TIMEOUT_MS
        : deploySeconds * 1_000
}

/** Reads the deploy timeout a queued job carries; a job enqueued before this existed gets the default. */
export function deployTimeoutMsFromContext(
    context: Record<string, unknown> | undefined
): number {
    const timeouts = context?.timeouts
    const record =
        typeof timeouts === 'object' && timeouts !== null
            ? (timeouts as Record<string, unknown>)
            : {}
    return positiveMs(record.deployMs) ?? DEFAULT_DEPLOY_TIMEOUT_MS
}
