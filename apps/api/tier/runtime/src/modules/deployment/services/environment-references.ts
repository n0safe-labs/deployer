import { isRecord } from '@n0safe-labs/type-guards'

import type {
    DeploymentDeadLetterJob,
    DeploymentQueueJob,
} from '@deployer/contracts-entities'

/**
 * DEPLOY-023 / DEPLOY-063: a queue job never carries an environment VALUE.
 *
 * The payload names each key by the same reference the release manifest uses (PROJ-021,
 * `env:<KEY>`), and the executor resolves the values from the encrypted service store when the
 * workload starts (`resolveJobEnvironment` in `deployment.service.ts`). Two invariants live here:
 *
 *  - `referencedQueueJobPayload` is applied at the queue's write seam, so nothing plaintext can be
 *    persisted into `deployment_queue_jobs` / `deployment_dead_letter_jobs` (the done-when of
 *    DEPLOY-023: a DB grep for an env value finds nothing in the job tables).
 *  - `maskQueueJobForRead` / `maskDeadLetterForRead` mask on read, so a row written before this
 *    change (a plaintext legacy payload) is not handed back through the API either.
 *
 * Both are deliberately explicit about intent: an environment map is recognised by its key
 * (`environment`, `environmentDomains.<domain>`, `runtimeEnvironmentVariables`), values are strings.
 *
 * The ONE exception is a build secret (PROJ-025): the builder needs the value at build time and the
 * payload is what the worker reads, so `buildSecrets` keeps its values in the stored row. It is
 * masked on read and its values are handed to the build-log redactor, so the API and the logs never
 * show them; moving the row to a reference is DEPLOY-063's by-reference delivery.
 */

export const ENVIRONMENT_REF_PREFIX = 'env:'
/** The same sentinel PROJ-021 uses for a masked secret, so both surfaces read alike. */
export const ENVIRONMENT_VALUE_MASK = '***'

/** A recorded snapshot, not a live map: a reference would be injected as a literal, so it is dropped. */
const RECORDED_SNAPSHOT_KEY = 'runtimeEnvironmentVariables'
const ENVIRONMENT_MAP_KEYS = new Set(['environment', RECORDED_SNAPSHOT_KEY])

/**
 * PROJ-025: BuildKit secrets live in the job's execution plan under their own key — they are not
 * the runtime env, so they are never rewritten to references (the builder needs the values), but
 * they are masked on read and redacted from the build log like every other secret.
 */
const BUILD_SECRET_MAP_KEY = 'buildSecrets'

export function environmentReference(key: string): string {
    return `${ENVIRONMENT_REF_PREFIX}${key}`
}

export function isEnvironmentReference(value: unknown): value is string {
    return typeof value === 'string' && value.startsWith(ENVIRONMENT_REF_PREFIX)
}

function rewriteMap(
    entry: unknown,
    rewrite: (key: string, value: string) => string
): unknown {
    if (!isRecord(entry)) return entry
    const rewritten: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(entry)) {
        rewritten[key] = typeof value === 'string' ? rewrite(key, value) : value
    }
    return rewritten
}

/**
 * Walks a job payload/context and rewrites every environment map it contains, so the same helper
 * serves the write side (values → refs) and the read side (any remaining value → mask).
 */
function rewriteEnvironmentMaps<T>(value: T, mode: 'reference' | 'mask'): T {
    const walk = (node: unknown): unknown => {
        if (Array.isArray(node)) return node.map(walk)
        if (!isRecord(node)) return node

        const rewritten: Record<string, unknown> = {}
        for (const [key, entry] of Object.entries(node)) {
            if (ENVIRONMENT_MAP_KEYS.has(key)) {
                if (mode === 'reference' && key === RECORDED_SNAPSHOT_KEY) {
                    continue
                }
                rewritten[key] = rewriteMap(entry, (name, current) =>
                    mode === 'reference'
                        ? environmentReference(name)
                        : isEnvironmentReference(current)
                          ? current
                          : ENVIRONMENT_VALUE_MASK
                )
                continue
            }
            if (mode === 'mask' && key === BUILD_SECRET_MAP_KEY) {
                rewritten[key] = rewriteMap(entry, () => ENVIRONMENT_VALUE_MASK)
                continue
            }
            if (key === 'environmentDomains' && isRecord(entry)) {
                rewritten[key] = Object.fromEntries(
                    Object.entries(entry).map(([domain, variables]) => [
                        domain,
                        rewriteMap(variables, (name, current) =>
                            mode === 'reference'
                                ? environmentReference(name)
                                : isEnvironmentReference(current)
                                  ? current
                                  : ENVIRONMENT_VALUE_MASK
                        ),
                    ])
                )
                continue
            }
            rewritten[key] = walk(entry)
        }
        return rewritten
    }

    return walk(value) as T
}

/** The write-side form of a job payload/context: every env value becomes its `env:<KEY>` reference. */
export function referencedQueueJobPayload<T>(payload: T): T {
    return rewriteEnvironmentMaps(payload, 'reference')
}

export function maskQueueJobForRead(
    job: DeploymentQueueJob
): DeploymentQueueJob {
    return {
        ...job,
        payload: rewriteEnvironmentMaps(job.payload, 'mask'),
        metadata: rewriteEnvironmentMaps(job.metadata, 'mask'),
    }
}

export function maskDeadLetterForRead(
    job: DeploymentDeadLetterJob
): DeploymentDeadLetterJob {
    return {
        ...job,
        payload: rewriteEnvironmentMaps(job.payload, 'mask'),
        metadata: rewriteEnvironmentMaps(job.metadata, 'mask'),
    }
}

/**
 * The plaintext values a legacy payload still carries, for build-log redaction (DEPLOY-044). A
 * payload written by this version carries references only, so this is empty for it; a row written
 * before the change keeps its secrets out of the build log until it is done.
 */
export function legacyEnvironmentValues(payload: unknown): string[] {
    const values: string[] = []
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
            for (const entry of node) walk(entry)
            return
        }
        if (!isRecord(node)) return
        for (const [key, entry] of Object.entries(node)) {
            if (
                (ENVIRONMENT_MAP_KEYS.has(key) ||
                    key === BUILD_SECRET_MAP_KEY) &&
                isRecord(entry)
            ) {
                for (const value of Object.values(entry)) {
                    if (
                        typeof value === 'string' &&
                        value.length > 0 &&
                        !isEnvironmentReference(value)
                    ) {
                        values.push(value)
                    }
                }
                continue
            }
            walk(entry)
        }
    }
    walk(payload)
    return values
}
