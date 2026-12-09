import type {
    EdgeFunctionDeployment,
    EdgeFunctionEnvRef,
    EdgeFunctionReasonCode,
    EdgeFunctionRuntime,
    EdgeFunctionSourceKind,
    EdgeFunctionVersion,
} from '@deployer/bff-contracts/modules/edge'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure words for the edge-function screen.
 *
 * The state, the deploy result and the rollback choices are derived here so the
 * list, the sheet and the ledger cannot disagree. In particular, `refused` and
 * `failed` NEVER produce the word "deployed" or a live tone.
 */

export const EDGE_RUNTIMES: readonly {
    value: EdgeFunctionRuntime
    label: string
    hint: string
}[] = [
    {
        value: 'javascript',
        label: 'JavaScript',
        hint: 'A module evaluated by the edge runtime.',
    },
    {
        value: 'wasm',
        label: 'WebAssembly',
        hint: 'A compiled .wasm artifact or an inline module reference.',
    },
    {
        value: 'container',
        label: 'Container',
        hint: 'A container image the provider runs at the edge.',
    },
]

export const EDGE_SOURCE_KINDS: readonly {
    value: EdgeFunctionSourceKind
    label: string
    hint: string
}[] = [
    {
        value: 'inline',
        label: 'Inline source',
        hint: 'The editor below is the source the provider receives.',
    },
    {
        value: 'artifact_ref',
        label: 'Artifact reference',
        hint: 'A reference into the artifact store; the source field holds the reference.',
    },
]

export function runtimeLabel(runtime: EdgeFunctionRuntime): string {
    return (
        EDGE_RUNTIMES.find((entry) => entry.value === runtime)?.label ?? runtime
    )
}

export function sourceKindLabel(kind: EdgeFunctionSourceKind): string {
    return (
        EDGE_SOURCE_KINDS.find((entry) => entry.value === kind)?.label ?? kind
    )
}

export const REASON_CODE_LABELS: Record<EdgeFunctionReasonCode, string> = {
    not_configured: 'No provider configured',
    provider_unreachable: 'Provider unreachable',
    provider_rejected: 'Provider rejected the request',
    invalid_response: 'Provider answered without success',
    invalid_target: 'Target refused before sending',
}

export function reasonCodeLabel(code: EdgeFunctionReasonCode): string {
    return REASON_CODE_LABELS[code]
}

/** The deployment state of the CURRENT definition, never a guess. */
export function edgeFunctionState(fn: {
    version: number
    deployedVersion: number | null
}): { tone: Tone; word: string; detail: string } {
    if (fn.deployedVersion === null) {
        return {
            tone: 'idle',
            word: 'Never deployed',
            detail: 'No provider has confirmed a deploy yet.',
        }
    }
    if (fn.deployedVersion === fn.version) {
        return {
            tone: 'live',
            word: 'Deployed',
            detail: `Version ${String(fn.version)} is confirmed by the provider.`,
        }
    }
    return {
        tone: 'motion',
        word: 'Changes not deployed',
        detail: `Version ${String(fn.version)} is edited; version ${String(fn.deployedVersion)} is the last confirmed deploy.`,
    }
}

/** `api.example.com/functions/handler` — the route the provider targets. */
export function functionTarget(fn: { domain: string; route: string }): string {
    return `${fn.domain}${fn.route}`
}

function detailReason(detail: Record<string, unknown>): string | null {
    return typeof detail.reason === 'string' ? detail.reason : null
}

function statusCodeOf(detail: Record<string, unknown>): string | null {
    return typeof detail.statusCode === 'number'
        ? `HTTP ${String(detail.statusCode)}`
        : null
}

/** One honest sentence for a deploy/rollback attempt. */
export function deployResultText(result: {
    action: 'deploy' | 'rollback'
    outcome: 'deployed' | 'refused' | 'failed'
    reasonCode: EdgeFunctionReasonCode | null
    detail: Record<string, unknown>
    version: number
}): string {
    const verb = result.action === 'rollback' ? 'Rollback' : 'Deploy'
    if (result.outcome === 'deployed') {
        return `${verb} succeeded: version ${String(result.version)} is confirmed by the provider.`
    }
    const reason = detailReason(result.detail)
    if (result.outcome === 'refused') {
        if (result.reasonCode === 'not_configured') {
            return `${verb} not sent: no edge provider is configured. The definition is stored; nothing was deployed.`
        }
        return `${verb} not sent: ${reason ?? reasonCodeLabel(result.reasonCode ?? 'invalid_target')}`
    }
    const status = statusCodeOf(result.detail)
    if (result.reasonCode === 'provider_rejected') {
        return `${verb} failed: the provider rejected it${status === null ? '' : ` (${status})`}. The previous deployed version is unchanged.`
    }
    if (result.reasonCode === 'provider_unreachable') {
        return `${verb} failed: the provider could not be reached${reason === null ? '' : ` (${reason})`}. Nothing was marked deployed.`
    }
    return `${verb} failed: the provider answered without a success marker${status === null ? '' : ` (${status})`}. Nothing was marked deployed.`
}

export function deployResultTone(result: {
    outcome: 'deployed' | 'refused' | 'failed'
}): Tone {
    if (result.outcome === 'deployed') return 'live'
    if (result.outcome === 'refused') return 'idle'
    return 'fault'
}

export function deploymentOutcomeText(row: EdgeFunctionDeployment): string {
    if (row.outcome === 'deployed') {
        return `${row.action === 'rollback' ? 'Rollback' : 'Deploy'} to v${String(row.version)} succeeded`
    }
    if (row.outcome === 'refused') {
        return `Not sent: ${detailReason(row.detail) ?? reasonCodeLabel(row.reasonCode ?? 'invalid_target')}`
    }
    return `Failed: ${row.reasonCode === null ? 'provider error' : reasonCodeLabel(row.reasonCode)}`
}

/**
 * Versions that may be rolled back to: stored, not newer than the current
 * definition, previously confirmed deployed, and different from the version
 * already live (rolling "back" to the live one does nothing).
 */
export function rollbackCandidates(
    versions: readonly EdgeFunctionVersion[],
    deployedVersions: ReadonlySet<number>,
    currentVersion: number,
    deployedVersion: number | null
): EdgeFunctionVersion[] {
    return versions
        .filter(
            (version) =>
                version.version <= currentVersion &&
                deployedVersions.has(version.version) &&
                version.version !== deployedVersion
        )
        .sort((left, right) => right.version - left.version)
}

/** Which versions the ledger says were deployed at least once. */
export function deployedVersionsOf(
    deployments: readonly EdgeFunctionDeployment[]
): Set<number> {
    return new Set(
        deployments
            .filter((row) => row.outcome === 'deployed')
            .map((row) => row.version)
    )
}

/** `KEY=secretRef`, or `KEY` for a plain environment name. */
export function envRefsToText(refs: readonly EdgeFunctionEnvRef[]): string {
    return refs
        .map((ref) =>
            ref.secretRef === null ? ref.key : `${ref.key}=${ref.secretRef}`
        )
        .join('\n')
}

/** References only: the right-hand side is a secret NAME, never a value. */
export function parseEnvRefLines(text: string): EdgeFunctionEnvRef[] {
    const refs: EdgeFunctionEnvRef[] = []
    const seen = new Set<string>()
    for (const raw of text.split('\n')) {
        const line = raw.trim()
        if (line === '' || line.startsWith('#')) continue
        const separator = line.indexOf('=')
        const key = (separator === -1 ? line : line.slice(0, separator)).trim()
        const secretRef =
            separator === -1 ? null : line.slice(separator + 1).trim() || null
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
            throw new Error(`"${key}" is not a valid environment name`)
        }
        if (seen.has(key)) {
            throw new Error(`"${key}" appears more than once`)
        }
        seen.add(key)
        refs.push({ key, secretRef })
    }
    return refs
}

/** A URL-safe default slug. The person may still change it before creating. */
export function slugFromName(name: string): string {
    return name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '')
}

/** The rollback result is shown in the same panel as a deploy. */
export function rollbackSelectionLabel(version: EdgeFunctionVersion): string {
    return `v${String(version.version)} · ${version.runtime} · ${version.route}`
}
