import type {
    EdgeFunctionDeploymentOutcome,
    EdgeFunctionEnvRef,
    EdgeFunctionReasonCode,
    EdgeFunctionRow,
} from '@deployer/nest-schema/global/runtime/edge-function'

import type { EdgeProviderOutcome } from './edge.provider'

/**
 * Edge-function rules that need no collaborators.
 *
 * The provider adapter, the service and the specs share these functions so a
 * status, a reason code or a rollback target cannot be interpreted differently
 * in three places.
 */

export const EDGE_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const
export const EDGE_WRITE_ROLES = ['owner', 'maintainer', 'deployer'] as const
export const EDGE_PLATFORM_ROLES = ['superAdmin', 'admin', 'operator'] as const

export const EDGE_ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
export const EDGE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

export const EDGE_PROVIDER_TIMEOUT_MS = 10_000

export type EdgeSnapshot = {
    readonly runtime: string
    readonly route: string
    readonly domain: string
    readonly sourceKind: string
    readonly source: string
    readonly envRefs: readonly EdgeFunctionEnvRef[]
}

/** The deployable fields; every change to one of them bumps the version. */
export function snapshotOf(row: EdgeFunctionRow): EdgeSnapshot {
    return {
        runtime: row.runtime,
        route: row.route,
        domain: row.domain,
        sourceKind: row.sourceKind,
        source: row.source,
        envRefs: row.envRefs,
    }
}

/** The snapshot an edit WOULD produce, without writing anything. */
export function edgeSnapshotFrom(
    current: EdgeFunctionRow,
    patch: {
        readonly runtime?: string
        readonly route?: string
        readonly domain?: string
        readonly sourceKind?: string
        readonly source?: string
        readonly envRefs?: readonly EdgeFunctionEnvRef[]
    }
): EdgeSnapshot {
    return {
        runtime: patch.runtime ?? current.runtime,
        route: patch.route ?? current.route,
        domain: patch.domain ?? current.domain,
        sourceKind: patch.sourceKind ?? current.sourceKind,
        source: patch.source ?? current.source,
        envRefs: patch.envRefs ?? current.envRefs,
    }
}

export function snapshotsEqual(
    left: EdgeSnapshot,
    right: EdgeSnapshot
): boolean {
    return (
        left.runtime === right.runtime &&
        left.route === right.route &&
        left.domain === right.domain &&
        left.sourceKind === right.sourceKind &&
        left.source === right.source &&
        envRefsEqual(left.envRefs, right.envRefs)
    )
}

function envRefsEqual(
    left: readonly EdgeFunctionEnvRef[],
    right: readonly EdgeFunctionEnvRef[]
): boolean {
    if (left.length !== right.length) return false
    for (let index = 0; index < left.length; index += 1) {
        const a = left[index]
        const b = right[index]
        if (a === undefined || b === undefined) return false
        if (a.key !== b.key || a.secretRef !== b.secretRef) return false
    }
    return true
}

/** Environment NAMES only: a value would be a secret, and this screen stores none. */
export function validateEnvRefs(
    refs: readonly EdgeFunctionEnvRef[]
):
    | { readonly ok: true; readonly refs: EdgeFunctionEnvRef[] }
    | { readonly ok: false; readonly reason: string } {
    const seen = new Set<string>()
    const normalized: EdgeFunctionEnvRef[] = []
    for (const ref of refs) {
        if (!EDGE_ENV_KEY_PATTERN.test(ref.key)) {
            return {
                ok: false,
                reason: `'${ref.key}' is not a valid environment name`,
            }
        }
        if (seen.has(ref.key)) {
            return { ok: false, reason: `'${ref.key}' appears more than once` }
        }
        seen.add(ref.key)
        normalized.push({
            key: ref.key,
            secretRef:
                ref.secretRef === null || ref.secretRef.trim() === ''
                    ? null
                    : ref.secretRef,
        })
    }
    return { ok: true, refs: normalized }
}

/**
 * The provider's typed status mapped to the ledger vocabulary.
 *
 * `invalid_target` never comes from the provider: the service decides it before
 * a call, so the mapping keeps the two sources of refusal separate.
 */
export function providerOutcomeOf(outcome: EdgeProviderOutcome): {
    readonly outcome: EdgeFunctionDeploymentOutcome
    readonly reasonCode: EdgeFunctionReasonCode | null
} {
    if (outcome.status === 'deployed') {
        return { outcome: 'deployed', reasonCode: null }
    }
    return { outcome: outcome.status, reasonCode: outcome.reasonCode }
}

/**
 * A rollback may only re-send a version that was confirmed deployed and is not
 * newer than the current definition. Anything else is refused as
 * `invalid_target` BEFORE the provider is called, so a typo cannot reach a
 * third party.
 */
export function rollbackTargetIssue(input: {
    readonly version: number
    readonly currentVersion: number
    readonly deployedVersions: ReadonlySet<number>
}): string | null {
    if (input.version > input.currentVersion) {
        return `Version ${String(input.version)} is newer than the current version ${String(input.currentVersion)}`
    }
    if (!input.deployedVersions.has(input.version)) {
        return `Version ${String(input.version)} was never deployed`
    }
    return null
}
