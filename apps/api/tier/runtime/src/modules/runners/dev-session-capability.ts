/**
 * Dev-session capability probe (D04).
 *
 * A dev session needs two runner facts this codebase does not currently expose
 * on `DeploymentRuntimeRunner` (`runtime-runner.interface.ts` carries only
 * `runnerType` + `executeRuntime`): an exec path into the workload (e.g.
 * Docker exec) and isolation sufficient to run one workload per user without
 * production traffic. Until a runner reports those facts, the probe answers
 * `supported: false` and names the missing fact — it never assumes Docker (or
 * any other engine) is present.
 *
 * The probe derives its answer only from facts the caller supplies: explicit
 * `execSupported` / `isolationSupported` booleans on the runner/facts object,
 * or the same fields under a `capabilities` bag. A runner type string alone
 * (e.g. `'docker'`) proves nothing and yields `supported: false`.
 * Primary wiring: add the optional `capabilities` field to the runner
 * interface and set it on the Docker/Swarm runners (see D04 report snippet);
 * this probe then answers from the real facts with no logic change.
 */

export type DevSessionCapabilityFacts = {
    readonly runnerType?: string | null
    readonly execSupported?: boolean
    readonly isolationSupported?: boolean
    readonly supportsExec?: boolean
    readonly supportsIsolation?: boolean
    readonly capabilities?: {
        readonly execSupported?: boolean
        readonly isolationSupported?: boolean
        readonly devSessionsSupported?: boolean
    } | null
}

export type DevSessionCapabilityProbeResult = {
    readonly supported: boolean
    readonly reason: string | null
    readonly execSupported: boolean
    readonly isolationSupported: boolean
}

const MANUAL_PATH =
    'Manual path: run the service locally (or deploy a normal release) and use the platform log/console views until this node reports dev-session exec + isolation support.'

function readFlag(
    facts: DevSessionCapabilityFacts,
    primary: 'execSupported' | 'isolationSupported',
    alias: 'supportsExec' | 'supportsIsolation'
): boolean | undefined {
    const direct =
        facts[primary] ?? facts[alias] ?? facts.capabilities?.[primary]
    return typeof direct === 'boolean' ? direct : undefined
}

/**
 * Probe whether the given runner (or fact bag) can host dev sessions.
 * `supported` is true only when both exec and isolation are explicitly true.
 */
export function probeDevSessionCapability(
    runnerOrFacts:
        | DevSessionCapabilityFacts
        | { readonly runnerType: string }
        | null
        | undefined
): DevSessionCapabilityProbeResult {
    if (runnerOrFacts === null || runnerOrFacts === undefined) {
        return {
            supported: false,
            reason: `No runtime runner is available to probe for dev sessions (missing fact: execSupported and isolationSupported). ${MANUAL_PATH}`,
            execSupported: false,
            isolationSupported: false,
        }
    }

    const facts = runnerOrFacts as DevSessionCapabilityFacts
    const runnerType = facts.runnerType ?? 'unknown'
    const exec = readFlag(facts, 'execSupported', 'supportsExec')
    const isolation = readFlag(facts, 'isolationSupported', 'supportsIsolation')
    const declared = facts.capabilities?.devSessionsSupported

    const missing = [
        ...(exec === undefined ? ['execSupported'] : []),
        ...(isolation === undefined ? ['isolationSupported'] : []),
    ]

    if (declared === true && exec === true && isolation === true) {
        return {
            supported: true,
            reason: null,
            execSupported: true,
            isolationSupported: true,
        }
    }
    if (exec === true && isolation === true && declared !== false) {
        return {
            supported: true,
            reason: null,
            execSupported: true,
            isolationSupported: true,
        }
    }

    const refusals: string[] = []
    if (missing.length > 0) {
        refusals.push(
            `runner '${runnerType}' does not report ${missing.join(' and ')} (missing fact${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}); a runner type name alone does not prove an exec/isolation path`
        )
    }
    if (exec === false) {
        refusals.push(`runner '${runnerType}' reports execSupported=false`)
    }
    if (isolation === false) {
        refusals.push(`runner '${runnerType}' reports isolationSupported=false`)
    }
    if (declared === false) {
        refusals.push(
            `runner '${runnerType}' reports devSessionsSupported=false`
        )
    }

    return {
        supported: false,
        reason: `dev_sessions_unsupported: ${refusals.join('; ') || 'dev sessions are not supported by this runner'}. ${MANUAL_PATH}`,
        execSupported: exec === true,
        isolationSupported: isolation === true,
    }
}
