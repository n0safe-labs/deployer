import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    NODE_AGENT_RUNTIME_DIR,
    NODE_AGENT_RUNTIME_SOCKET,
    NODE_AGENT_RUNTIME_VOLUME,
} from '../node-agent-runtime.consts'

import type { EnvService } from '@deployer/shared/config/env/env.module'

/**
 * The workload runtime door provisioning resolved from the runtime tier's environment. Disabled is the default and
 * means no runtime volume mount and no runtime-door env vars reach a workload. When enabled the runner mounts ONLY the
 * dedicated runtime volume and refuses invalid socket/volume/owner configuration with a typed RuntimeInvalid.
 */
export type WorkloadRuntimeProvisioning =
    | { readonly enabled: false }
    | {
          readonly enabled: true
          readonly socketPath: string
          readonly volumeName: string
      }

const NAMED_VOLUME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const RESERVED_VOLUME_NAMES = new Set([
    'deployer-node-agent-run',
    'deployer-node-agent-admin',
    'deployer-node-agent-data',
    'api_local_db_data_prod',
])

const RUNTIME_ENV_PREFIX = 'DEPLOYER_RUNTIME_'
const RUNTIME_ENV_EXACT = new Set(['DEPLOYER_PLATFORM'])

function envValue(env: EnvService, key: string): unknown {
    try {
        const read = (env as { readonly get?: (name: string) => unknown }).get
        if (typeof read === 'function') {
            const value = read.call(env, key)
            if (value !== undefined) return value
        }
    } catch {
        // Fall through to the process environment below.
    }
    return process.env[key]
}

function stringOrUndefined(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined
    return typeof value === 'string' ? value.trim() : String(value).trim()
}

function truthySwitch(value: unknown): boolean {
    if (value === true) return true
    if (typeof value !== 'string') return false
    const normalized = value.trim().toLowerCase()
    return normalized === 'true' || normalized === '1'
}

function validateOwnerEnv(
    env: EnvService,
    name: 'NODE_AGENT_SOCKET_UID' | 'NODE_AGENT_SOCKET_GID'
): void {
    const raw = stringOrUndefined(envValue(env, name))
    if (raw === undefined || raw === '') return
    if (!/^\d+$/.test(raw) || Number(raw) > 2_147_483_647) {
        throw new RuntimeInvalid({
            reason: `${name}=${raw} is not a valid non-negative socket owner id for the workload runtime door`,
        })
    }
}

/**
 * Resolve and validate the explicit workload runtime door config. Only `NODE_AGENT_RUNTIME_ENABLED=true|1` enables
 * it; every other value (including typos) stays off. When enabled:
 *  - the socket must be inside the dedicated runtime directory, never the node/admin socket or a host path;
 *  - the volume must be a safe named volume, never the agent run/admin/data volumes or the local DB volume;
 *  - socket owner UID/GID values, when configured, must be non-negative integer ids.
 */
export function resolveWorkloadRuntimeProvisioning(
    env: EnvService
): WorkloadRuntimeProvisioning {
    if (!truthySwitch(envValue(env, 'NODE_AGENT_RUNTIME_ENABLED'))) {
        return { enabled: false }
    }

    const configuredSocket = stringOrUndefined(
        envValue(env, 'NODE_AGENT_RUNTIME_SOCKET')
    )
    const socketPath =
        configuredSocket === undefined || configuredSocket === ''
            ? NODE_AGENT_RUNTIME_SOCKET
            : configuredSocket
    if (
        socketPath.includes('\0') ||
        /\s/.test(socketPath) ||
        socketPath.split(/[\\/]/).includes('..') ||
        !socketPath.startsWith(`${NODE_AGENT_RUNTIME_DIR}/`) ||
        socketPath.length <= NODE_AGENT_RUNTIME_DIR.length + 1
    ) {
        throw new RuntimeInvalid({
            reason: `NODE_AGENT_RUNTIME_SOCKET=${JSON.stringify(socketPath)} must be an absolute socket inside the dedicated runtime directory ${NODE_AGENT_RUNTIME_DIR}`,
        })
    }
    const nodeSocket = stringOrUndefined(envValue(env, 'NODE_AGENT_SOCKET'))
    const adminSocket = stringOrUndefined(
        envValue(env, 'NODE_AGENT_ADMIN_SOCKET')
    )
    if (socketPath === nodeSocket || socketPath === adminSocket) {
        throw new RuntimeInvalid({
            reason: 'NODE_AGENT_RUNTIME_SOCKET must be the dedicated runtime door, never the node-agent or admin socket',
        })
    }

    const configuredVolume = stringOrUndefined(
        envValue(env, 'NODE_AGENT_RUNTIME_VOLUME')
    )
    const volumeName =
        configuredVolume === undefined || configuredVolume === ''
            ? NODE_AGENT_RUNTIME_VOLUME
            : configuredVolume
    if (
        !NAMED_VOLUME.test(volumeName) ||
        RESERVED_VOLUME_NAMES.has(volumeName)
    ) {
        throw new RuntimeInvalid({
            reason: `NODE_AGENT_RUNTIME_VOLUME=${JSON.stringify(volumeName)} must be a dedicated named volume, never the agent run/admin/data volume`,
        })
    }

    validateOwnerEnv(env, 'NODE_AGENT_SOCKET_UID')
    validateOwnerEnv(env, 'NODE_AGENT_SOCKET_GID')

    return { enabled: true, socketPath, volumeName }
}

/**
 * Filter runtime-door environment variables out of a workload's env map while the door is disabled. When enabled the
 * supplied map is passed through unchanged (the workflow owns minting/injecting the token); the only extra refusal is a
 * supplied socket path that contradicts the resolved dedicated socket.
 */
export function workloadRuntimeEnvironment(
    provisioning: WorkloadRuntimeProvisioning,
    environmentVariables: Readonly<Record<string, string>> | undefined
): Record<string, string> | undefined {
    if (environmentVariables === undefined) return undefined
    if (provisioning.enabled) {
        const suppliedSocket = environmentVariables.DEPLOYER_RUNTIME_SOCKET
        if (
            suppliedSocket !== undefined &&
            suppliedSocket !== provisioning.socketPath
        ) {
            throw new RuntimeInvalid({
                reason: `DEPLOYER_RUNTIME_SOCKET=${JSON.stringify(suppliedSocket)} does not match the enabled workload runtime socket ${provisioning.socketPath}`,
            })
        }
        return { ...environmentVariables }
    }
    const filtered: Record<string, string> = {}
    for (const [key, value] of Object.entries(environmentVariables)) {
        if (key.startsWith(RUNTIME_ENV_PREFIX) || RUNTIME_ENV_EXACT.has(key)) {
            continue
        }
        filtered[key] = value
    }
    return filtered
}
