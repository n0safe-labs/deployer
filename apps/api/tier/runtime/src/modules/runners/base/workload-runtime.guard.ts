import { join } from 'node:path'

import type { EnvService } from '@deployer/shared/config/env/env.module'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    NODE_AGENT_RUNTIME_DIR,
    NODE_AGENT_RUNTIME_SOCKET,
    NODE_AGENT_RUNTIME_VOLUME,
} from '../node-agent-runtime.consts'

import { resolveRuntimeSocketOwnership } from './runtime-socket-ownership'
import {
    DEFAULT_RUNTIME_TOKEN_DIR,
    failedPrecondition,
} from './workload-hardening'

/**
 * Dedicated directory for the per-deployment runtime token files. Kept apart
 * from `/run/deployer-runtime` (the node-agent socket volume) so Docker,
 * Swarm, Compose, Kubernetes and Nomad can mount both without a target
 * collision, while the SDK reads the env-pointed `DEPLOYER_RUNTIME_TOKEN_FILE`
 * (or its default `/run/deployer-runtime-token/token`).
 */
export const WORKLOAD_TOKEN_MOUNT_DIR = DEFAULT_RUNTIME_TOKEN_DIR

export type WorkloadMountLike = {
    readonly type: string
    readonly source: string
    readonly target: string
    readonly readOnly?: boolean
}

export type WorkloadTokenMountContext = {
    readonly deploymentId: string
    readonly serviceId: string
    readonly env?:
        EnvService | { readonly get?: (name: string) => unknown } | undefined
}

type RuntimeEnvLike =
    EnvService | { readonly get?: (name: string) => unknown } | undefined

/** True for any target under the runtime socket or token mount directories. */
export function isRuntimeDoorMountTarget(target: string): boolean {
    return (
        target === NODE_AGENT_RUNTIME_DIR ||
        target.startsWith(`${NODE_AGENT_RUNTIME_DIR}/`) ||
        target === WORKLOAD_TOKEN_MOUNT_DIR ||
        target.startsWith(`${WORKLOAD_TOKEN_MOUNT_DIR}/`)
    )
}

const safeTokenSegment = (value: string): string =>
    value.replace(/[^A-Za-z0-9_.-]/g, '_')

/** Per-deployment host directory carrying the workload token files. */
export function workloadTokenHostDirectory(input: {
    readonly baseDir: string
    readonly deploymentId: string
    readonly serviceId: string
}): string {
    return join(
        input.baseDir,
        safeTokenSegment(input.deploymentId),
        safeTokenSegment(input.serviceId)
    )
}

function workloadTokenBaseDir(env: RuntimeEnvLike): string {
    const configured = stringOrUndefined(
        envValue(env, 'DEPLOYER_RUNTIME_TOKEN_DIR')
    )
    if (configured !== undefined && configured !== '') return configured
    const workspace = stringOrUndefined(envValue(env, 'WORKSPACE_DIR'))
    return workspace !== undefined && workspace !== ''
        ? join(workspace, 'runtime-tokens')
        : '/var/lib/deployer/runtime-tokens'
}

export function workloadTokenMountSource(input: {
    readonly deploymentId: string
    readonly serviceId: string
    readonly env?: RuntimeEnvLike
}): string {
    return workloadTokenHostDirectory({
        baseDir: workloadTokenBaseDir(input.env),
        deploymentId: input.deploymentId,
        serviceId: input.serviceId,
    })
}

/**
 * Platform-owned token-file mount: a read-only bind of THIS deployment's
 * host token directory at the dedicated token target. Anything else (wrong
 * source, target, type or read-write) is user input and stays behind the
 * normal mount-source guard.
 */
export function isTrustedWorkloadTokenFileMount(
    mount: WorkloadMountLike,
    context: WorkloadTokenMountContext
): boolean {
    if (
        mount.type !== 'bind' ||
        mount.target !== WORKLOAD_TOKEN_MOUNT_DIR ||
        mount.readOnly !== true
    ) {
        return false
    }
    if (
        mount.source.includes('\0') ||
        mount.source.split(/[\\/]/).includes('..')
    ) {
        return false
    }
    return (
        mount.source ===
        workloadTokenMountSource({
            deploymentId: context.deploymentId,
            serviceId: context.serviceId,
            env: context.env,
        })
    )
}

export function selectWorkloadTokenFileMount(
    mounts: readonly WorkloadMountLike[] | undefined,
    context: WorkloadTokenMountContext
): WorkloadMountLike | null {
    for (const mount of mounts ?? []) {
        if (isTrustedWorkloadTokenFileMount(mount, context)) return mount
    }
    return null
}

/**
 * Refuse a run whose env requests token-file delivery but whose platform mount
 * was not supplied (never silently start without the credential file).
 */
export function workloadTokenFileDeliveryViolation(input: {
    readonly provisioning: WorkloadRuntimeProvisioning
    readonly environmentVariables: Readonly<Record<string, string>> | undefined
    readonly tokenMount: WorkloadMountLike | null
    readonly deploymentId: string
    readonly serviceId: string
}): RuntimeInvalid | null {
    if (!input.provisioning.enabled) return null
    const requested =
        input.environmentVariables?.DEPLOYER_RUNTIME_TOKEN_FILE !== undefined ||
        input.environmentVariables?.DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS !==
            undefined
    if (requested && input.tokenMount === null) {
        return failedPrecondition(
            `workload token-file delivery is requested but no trusted token-directory mount at ${WORKLOAD_TOKEN_MOUNT_DIR} was provided for deployment ${input.deploymentId} service ${input.serviceId}`
        )
    }
    return null
}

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
          readonly socketUid: number
          readonly socketGid: number
          readonly socketMode: number
          readonly tokenPath: string
          readonly tokenMode: number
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

function envValue(env: RuntimeEnvLike, key: string): unknown {
    try {
        if (env !== undefined && typeof env.get === 'function') {
            const read = env.get as (this: unknown, name: string) => unknown
            const value: unknown = read.call(env, key)
            if (value !== undefined) return value
        }
    } catch {
        // Fall through to the process environment below.
    }
    return process.env[key]
}

function stringOrUndefined(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined
    if (typeof value === 'string') return value.trim()
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value).trim()
    }
    return undefined
}

function enabledByDefault(value: unknown): boolean {
    if (value === true || value === undefined || value === null) return true
    if (typeof value !== 'string') return false
    const normalized = value.trim().toLowerCase()
    return normalized === '' || normalized === 'true' || normalized === '1'
}

function resolveRuntimeDoorOwnership(env: EnvService) {
    return resolveRuntimeSocketOwnership({
        uid: stringOrUndefined(envValue(env, 'NODE_AGENT_SOCKET_UID')),
        gid: stringOrUndefined(envValue(env, 'NODE_AGENT_SOCKET_GID')),
        tokenPath: stringOrUndefined(
            envValue(env, 'NODE_AGENT_RUNTIME_TOKEN_PATH')
        ),
    })
}

/**
 * Resolve and validate the workload runtime door config. The door is enabled by default; only an explicit
 * `NODE_AGENT_RUNTIME_ENABLED=false|0` (or unknown value) disables it. When enabled:
 *  - the socket must be inside the dedicated runtime directory, never the node/admin socket or a host path;
 *  - the volume must be a safe named volume, never the agent run/admin/data volumes or the local DB volume;
 *  - socket owner UID/GID values, when configured, must be non-negative integer ids.
 */
export function resolveWorkloadRuntimeProvisioning(
    env: EnvService
): WorkloadRuntimeProvisioning {
    if (!enabledByDefault(envValue(env, 'NODE_AGENT_RUNTIME_ENABLED'))) {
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

    const ownership = resolveRuntimeDoorOwnership(env)

    return {
        enabled: true,
        socketPath,
        volumeName,
        socketUid: ownership.uid,
        socketGid: ownership.gid,
        socketMode: ownership.socketMode,
        tokenPath: ownership.tokenPath,
        tokenMode: ownership.tokenMode,
    }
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
        const suppliedTokenPath =
            environmentVariables.DEPLOYER_RUNTIME_TOKEN_PATH
        if (
            suppliedTokenPath !== undefined &&
            suppliedTokenPath !== provisioning.tokenPath
        ) {
            throw new RuntimeInvalid({
                reason: `DEPLOYER_RUNTIME_TOKEN_PATH=${JSON.stringify(suppliedTokenPath)} does not match the enabled workload runtime token path ${provisioning.tokenPath}`,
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

/**
 * Compose-model variant of {@link workloadRuntimeEnvironment}: takes `K=V`
 * entries, filters runtime-door keys while disabled and validates the socket /
 * token path pair against the resolved enabled door.
 */
export function workloadRuntimeEnvEntries(
    provisioning: WorkloadRuntimeProvisioning,
    entries: readonly string[] | Readonly<Record<string, string>> | undefined
): string[] {
    const record: Record<string, string> = {}
    const bare: string[] = []
    const list: readonly string[] = Array.isArray(entries)
        ? (entries as readonly string[])
        : entries === undefined
          ? []
          : Object.entries(entries as Readonly<Record<string, string>>).map(
                ([key, value]) => `${key}=${value}`
            )
    for (const entry of list) {
        const separator = entry.indexOf('=')
        if (separator <= 0) {
            bare.push(entry)
            continue
        }
        record[entry.slice(0, separator)] = entry.slice(separator + 1)
    }
    const filtered = workloadRuntimeEnvironment(provisioning, record) ?? {}
    return [
        ...bare.filter((entry) => {
            if (provisioning.enabled) return true
            const key = entry.trim()
            return (
                !key.startsWith(RUNTIME_ENV_PREFIX) &&
                !RUNTIME_ENV_EXACT.has(key)
            )
        }),
        ...Object.entries(filtered).map(([key, value]) => `${key}=${value}`),
    ]
}
