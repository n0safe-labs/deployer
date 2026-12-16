import { Effect } from 'effect'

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
    readonly probeDetails?: {
        readonly exec?: string
        readonly isolation?: string
    }
    readonly capabilities?: {
        readonly execSupported?: boolean
        readonly isolationSupported?: boolean
        readonly devSessionsSupported?: boolean
    } | null
}

/** Runners whose provisioner cannot isolate a dev workload (no egress=none/no-route support). */
export const DEV_SESSION_UNSUPPORTED_RUNNER_TYPES: readonly string[] = [
    'kubernetes',
    'nomad',
    'compose',
]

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
    const unsupportedRunner =
        DEV_SESSION_UNSUPPORTED_RUNNER_TYPES.includes(runnerType)

    if (
        !unsupportedRunner &&
        declared === true &&
        exec === true &&
        isolation === true
    ) {
        return {
            supported: true,
            reason: null,
            execSupported: true,
            isolationSupported: true,
        }
    }
    if (
        !unsupportedRunner &&
        exec === true &&
        isolation === true &&
        declared !== false
    ) {
        return {
            supported: true,
            reason: null,
            execSupported: true,
            isolationSupported: true,
        }
    }

    const refusals: string[] = []
    if (unsupportedRunner) {
        refusals.push(
            `runner '${runnerType}' cannot host dev sessions: no isolated dev-session provisioner exists for it (missing dependency: isolated dev-session exec/isolation provisioner for runner '${runnerType}'; Docker/Swarm only)`
        )
    }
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
    if (facts.probeDetails?.exec !== undefined && exec !== true) {
        refusals.push(`exec probe: ${facts.probeDetails.exec}`)
    }
    if (facts.probeDetails?.isolation !== undefined && isolation !== true) {
        refusals.push(`isolation probe: ${facts.probeDetails.isolation}`)
    }

    return {
        supported: false,
        reason: `dev_sessions_unsupported: ${refusals.join('; ') || 'dev sessions are not supported by this runner'}. ${MANUAL_PATH}`,
        execSupported: exec === true,
        isolationSupported: isolation === true,
    }
}

export type DockerDevSessionProbeEngine = {
    readonly ping: () => Effect.Effect<boolean>
    readonly info: () => Effect.Effect<
        { readonly ServerVersion?: string },
        unknown
    >
    readonly containers: {
        readonly list: () => Effect.Effect<
            readonly { readonly Id?: string; readonly State?: string }[],
            unknown
        >
    }
    readonly exec: {
        readonly capture: (
            id: string,
            cmd: string[]
        ) => Effect.Effect<
            { readonly exitCode: number; readonly output: string },
            unknown
        >
    }
}

export type IsolationProbeResult = {
    readonly isolationSupported: boolean
    readonly reason?: string | undefined
}

/**
 * Real Docker runner capability probe: measures engine reachability, a real
 * exec call and the bound isolated-provisioner capability. Any fact that
 * cannot be established is refused with its reason — never assumed.
 */
export function probeDockerDevSessionCapability(
    engine: DockerDevSessionProbeEngine,
    isolationProbe?: () => Effect.Effect<IsolationProbeResult, unknown>
): Effect.Effect<DevSessionCapabilityProbeResult> {
    return Effect.gen(function* () {
        const details: { exec?: string; isolation?: string } = {}
        const alive = yield* engine
            .ping()
            .pipe(Effect.catch(() => Effect.succeed(false)))
        if (!alive) {
            details.exec = 'docker engine ping failed (engine unreachable)'
            details.isolation = 'docker engine ping failed (engine unreachable)'
            return probeDevSessionCapability({
                runnerType: 'docker',
                execSupported: false,
                isolationSupported: false,
                probeDetails: details,
            })
        }

        const info = yield* engine.info().pipe(
            Effect.map((value) => ({
                ok: true as const,
                hasVersion:
                    typeof value.ServerVersion === 'string' &&
                    value.ServerVersion.length > 0,
            })),
            Effect.catch((error: unknown) =>
                Effect.succeed({
                    ok: false as const,
                    hasVersion: false,
                    error:
                        error instanceof Error ? error.message : String(error),
                })
            )
        )
        if (!info.ok || !info.hasVersion) {
            const detail = !info.ok
                ? `docker info probe failed: ${info.error}`
                : 'docker info returned no ServerVersion'
            details.exec = detail
            details.isolation = detail
            return probeDevSessionCapability({
                runnerType: 'docker',
                execSupported: false,
                isolationSupported: false,
                probeDetails: details,
            })
        }

        let execSupported = false
        const listed = yield* engine.containers.list().pipe(
            Effect.map((rows) => ({ ok: true as const, rows })),
            Effect.catch((error: unknown) =>
                Effect.succeed({
                    ok: false as const,
                    rows: [] as readonly {
                        readonly Id?: string
                        readonly State?: string
                    }[],
                    error:
                        error instanceof Error ? error.message : String(error),
                })
            )
        )
        if (!listed.ok) {
            details.exec = `docker exec probe could not list containers: ${listed.error}`
        } else {
            const running =
                listed.rows.find(
                    (row) =>
                        row.State === 'running' &&
                        typeof row.Id === 'string' &&
                        row.Id.length > 0
                ) ?? listed.rows.find((row) => typeof row.Id === 'string')
            if (running?.Id === undefined) {
                details.exec =
                    'docker exec probe could not run: no running container is available to verify docker exec'
            } else {
                const result = yield* engine.exec
                    .capture(running.Id, ['sh', '-lc', 'true'])
                    .pipe(
                        Effect.catch((error: unknown) =>
                            Effect.succeed({
                                exitCode: -1,
                                output:
                                    error instanceof Error
                                        ? error.message
                                        : String(error),
                            })
                        )
                    )
                if (result.exitCode === 0) {
                    execSupported = true
                } else {
                    details.exec = `docker exec probe failed (exit ${String(result.exitCode)}): ${result.output.slice(0, 300)}`
                }
            }
        }

        let isolationSupported = false
        if (isolationProbe === undefined) {
            details.isolation =
                'isolated dev workload provisioner capability is not bound (missing dependency: DevSessionWorkloadProvisionerPort.probeCapability)'
        } else {
            const isolation = yield* isolationProbe().pipe(
                Effect.catch((error: unknown) =>
                    Effect.succeed({
                        isolationSupported: false,
                        reason:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    })
                )
            )
            isolationSupported = isolation.isolationSupported
            if (!isolationSupported) {
                details.isolation =
                    isolation.reason ??
                    'isolated dev workload provisioner reported unsupported'
            }
        }

        return probeDevSessionCapability({
            runnerType: 'docker',
            execSupported,
            isolationSupported,
            probeDetails: details,
        })
    })
}
