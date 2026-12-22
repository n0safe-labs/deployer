import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { Context, Effect } from 'effect'

const execFileAsync = promisify(execFile)

export const COSIGN_ENFORCE_DEPENDENCY = 'cosign-enforce'
export const COSIGN_ENFORCE_MANUAL_PATH =
    'Operator → Images → policy (install cosign on the node and ensure cosign enforcement is available)'

export type CosignProbeCommandResult = {
    readonly code: number
    readonly stdout: string
    readonly stderr: string
}

/** Injectable so a spec can answer the cosign probe without installing it. */
export type CosignProbeCommandRunner = (
    command: string,
    args: readonly string[]
) => Promise<CosignProbeCommandResult>

export type RuntimeAppCosignEnforceProbeResult = {
    readonly available: boolean
    readonly reason: string | null
}

const COSIGN_PROBE_TIMEOUT_MS = 5_000

const runCommand: CosignProbeCommandRunner = async (command, args) => {
    try {
        const result = await execFileAsync(command, [...args], {
            timeout: COSIGN_PROBE_TIMEOUT_MS,
            maxBuffer: 1024 * 1024,
        })
        return {
            code: 0,
            stdout: result.stdout,
            stderr: result.stderr,
        }
    } catch (cause) {
        const error = cause as {
            code?: number | string
            stdout?: string
            stderr?: string
            message?: string
        }
        if (error.code === 'ENOENT') {
            return {
                code: 127,
                stdout: '',
                stderr: `${command} is not installed on this node`,
            }
        }
        return {
            code: typeof error.code === 'number' ? error.code : 1,
            stdout: error.stdout ?? '',
            stderr: error.stderr ?? error.message ?? String(cause),
        }
    }
}

const truncate = (value: string, limit = 500): string =>
    value.length <= limit ? value : `${value.slice(0, limit)}…`

/**
 * Real capability probe for cosign supply-chain enforcement: runs the node's
 * `cosign version` binary. A missing or failing binary is a typed unavailable
 * result, never a fabricated capability.
 */
export async function probeCosignTool(
    run: CosignProbeCommandRunner = runCommand
): Promise<RuntimeAppCosignEnforceProbeResult> {
    try {
        const result = await run('cosign', ['version'])
        if (result.code === 0) {
            return { available: true, reason: null }
        }
        const detail =
            result.code === 127
                ? 'cosign is not installed on this node'
                : `cosign is not usable: ${truncate(
                      result.stderr || result.stdout || 'the probe failed'
                  )}`
        return { available: false, reason: detail }
    } catch (cause) {
        return {
            available: false,
            reason: `cosign probe failed: ${truncate(
                cause instanceof Error ? cause.message : String(cause)
            )}`,
        }
    }
}

export type RuntimeAppCosignEnforcePortShape = {
    readonly probe: () => Effect.Effect<RuntimeAppCosignEnforceProbeResult>
}

/** Capability port for real cosign-enforce supply-chain availability on this node. */
export class RuntimeAppCosignEnforcePort extends Context.Service<
    RuntimeAppCosignEnforcePort,
    RuntimeAppCosignEnforcePortShape
>()('runtime/RuntimeAppCosignEnforcePort') {
    static readonly live = class RuntimeAppCosignEnforcePortImpl implements RuntimeAppCosignEnforcePortShape {
        constructor(
            private readonly run: CosignProbeCommandRunner = runCommand
        ) {}

        probe(): ReturnType<RuntimeAppCosignEnforcePortShape['probe']> {
            return Effect.promise(() => probeCosignTool(this.run))
        }
    }
}
