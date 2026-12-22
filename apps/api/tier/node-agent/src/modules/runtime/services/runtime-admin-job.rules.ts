import { createHash } from 'node:crypto'

import type { RuntimeAdminJobPayload } from '@deployer/node-agent-contracts/node/runtime-job'

export const RUNTIME_ADMIN_JOB_DOCKER_ENGINE_MANUAL_PATH =
    'Operator → Runtime → Docker engine on the target node (verify the node agent Docker socket and daemon)'
export const RUNTIME_ADMIN_JOB_EXECUTOR_MANUAL_PATH =
    'Operator → Runtime → jobs (register an executor for this job kind)'
export const RUNTIME_ADMIN_JOB_DEPLOYMENT_IMAGE_MANUAL_PATH =
    'Operator → Deployments → deploy a digest-pinned image'
export const RUNTIME_ADMIN_JOB_NODE_TRANSPORT_MANUAL_PATH =
    'Mount NODE_AGENT_ADMIN_SOCKETS (JSON map nodeId -> admin socket path) or NODE_AGENT_ADMIN_SOCKET for the target node'
export const RUNTIME_ADMIN_JOB_STORE_MANUAL_PATH =
    'Operator → Runtime → node agent local store (verify the node agent data directory)'

const DIGEST_IMAGE_PATTERN = /^[^\s@]+@sha256:[0-9a-f]{64}$/
const USER_PATTERN = /^(\d+)(?::(\d+))?$/
const FORBIDDEN_NETWORK_MODES = new Set(['host', 'bridge', 'default'])

export const RUNTIME_ADMIN_JOB_TMPFS_TMP = 'rw,noexec,nosuid,nodev,size=64m'
export const RUNTIME_ADMIN_JOB_LOG_CONFIG = {
    Type: 'json-file' as const,
    Config: {
        'max-size': '10m',
        'max-file': '3',
    },
}

export type RuntimeAdminJobDockerSpec = {
    readonly name: string
    readonly Image: string
    readonly Cmd: readonly string[]
    readonly Env: readonly string[]
    readonly Labels: Readonly<Record<string, string>>
    readonly User: string
    readonly WorkingDir: string
    readonly seccompProfile: 'RuntimeDefault'
    readonly HostConfig: {
        readonly NetworkMode: string
        readonly CapDrop: readonly string[]
        readonly CapAdd: readonly string[]
        readonly SecurityOpt: readonly string[]
        readonly ReadonlyRootfs: true
        readonly Tmpfs: Readonly<Record<string, string>>
        readonly PidsLimit: number
        readonly Memory: number
        readonly MemorySwap: number
        readonly NanoCpus: number
        readonly Privileged: false
        readonly PublishAllPorts: false
        readonly PortBindings: Readonly<Record<string, never>>
        readonly LogConfig: {
            readonly Type: 'json-file'
            readonly Config: Readonly<Record<string, string>>
        }
    }
}

export type RuntimeAdminJobHardeningCheck =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly field: string
          readonly message: string
      }

const fail = (
    field: string,
    message: string
): RuntimeAdminJobHardeningCheck => ({
    ok: false,
    field,
    message,
})

/**
 * Pure check that the built Docker spec still carries every hardening
 * invariant. The executor refuses with `hardening_not_applied` when this
 * fails instead of sending a weakened container to the engine.
 */
export function verifyRuntimeAdminJobSpecHardening(
    spec: RuntimeAdminJobDockerSpec
): RuntimeAdminJobHardeningCheck {
    if (!DIGEST_IMAGE_PATTERN.test(spec.Image)) {
        return fail('Image', 'Task image must be pinned by sha256 digest')
    }
    if (
        spec.Cmd.length < 1 ||
        spec.Cmd.length > 64 ||
        spec.Cmd.some((arg) => arg.length === 0 || arg.length > 4096)
    ) {
        return fail('Cmd', 'Task command must contain 1 to 64 bounded args')
    }
    const userMatch = USER_PATTERN.exec(spec.User)
    if (userMatch === null) {
        return fail('User', 'Task container must run as a numeric user')
    }
    const uid = Number(userMatch[1])
    const gid = Number(userMatch[2] ?? userMatch[1])
    if (
        !Number.isSafeInteger(uid) ||
        !Number.isSafeInteger(gid) ||
        uid <= 0 ||
        gid <= 0
    ) {
        return fail(
            'User',
            'Task container must run as a non-root numeric uid/gid'
        )
    }
    const host = spec.HostConfig
    const specCheck = spec as unknown as {
        readonly seccompProfile: unknown
        readonly HostConfig: {
            readonly Privileged: unknown
            readonly ReadonlyRootfs: unknown
            readonly PublishAllPorts: unknown
            readonly LogConfig: {
                readonly Type: unknown
                readonly Config: Readonly<Record<string, unknown>>
            }
        }
    }
    const hostCheck = specCheck.HostConfig
    if (hostCheck.Privileged !== false) {
        return fail('Privileged', 'Task container must not be privileged')
    }
    if (hostCheck.ReadonlyRootfs !== true) {
        return fail(
            'ReadonlyRootfs',
            'Task container root filesystem must be read-only'
        )
    }
    if (!host.CapDrop.includes('ALL')) {
        return fail('CapDrop', 'Task container must drop ALL capabilities')
    }
    if (host.CapAdd.length > 0) {
        return fail('CapAdd', 'Task container must not add capabilities')
    }
    if (
        !host.SecurityOpt.some((opt) => /no-new-privileges/i.test(opt)) ||
        host.SecurityOpt.some((opt) => /unconfined/i.test(opt))
    ) {
        return fail(
            'SecurityOpt',
            'Task container must set no-new-privileges without unconfined options'
        )
    }
    if (specCheck.seccompProfile !== 'RuntimeDefault') {
        return fail(
            'seccompProfile',
            'Task container must use the RuntimeDefault seccomp profile'
        )
    }
    if (
        !Number.isInteger(host.PidsLimit) ||
        host.PidsLimit <= 0 ||
        host.PidsLimit > 65_536
    ) {
        return fail('PidsLimit', 'Task container pidsLimit must be bounded')
    }
    if (
        !Number.isInteger(host.Memory) ||
        host.Memory <= 0 ||
        host.MemorySwap !== host.Memory
    ) {
        return fail(
            'Memory',
            'Task container memory and memory swap must be bounded and equal'
        )
    }
    if (!Number.isInteger(host.NanoCpus) || host.NanoCpus <= 0) {
        return fail('NanoCpus', 'Task container nanoCpus must be positive')
    }
    const networkMode = host.NetworkMode
    if (
        typeof networkMode !== 'string' ||
        networkMode.length === 0 ||
        FORBIDDEN_NETWORK_MODES.has(networkMode)
    ) {
        return fail(
            'NetworkMode',
            'Task container must not use host, bridge or default networking'
        )
    }
    const hostRecord = host as unknown as Record<string, unknown>
    if (
        (Array.isArray(hostRecord.Binds) && hostRecord.Binds.length > 0) ||
        (Array.isArray(hostRecord.Mounts) && hostRecord.Mounts.length > 0)
    ) {
        return fail('Mounts', 'Task container must not mount host paths')
    }
    if (
        hostCheck.PublishAllPorts !== false ||
        Object.keys(host.PortBindings).length > 0
    ) {
        return fail('PortBindings', 'Task container must not publish ports')
    }
    const tmpfs = host.Tmpfs['/tmp']
    if (
        typeof tmpfs !== 'string' ||
        !tmpfs.includes('noexec') ||
        !tmpfs.includes('nosuid') ||
        !tmpfs.includes('nodev') ||
        !/size=\d+m/.test(tmpfs)
    ) {
        return fail('Tmpfs', 'Task container /tmp tmpfs must be bounded')
    }
    if (
        hostCheck.LogConfig.Type !== 'json-file' ||
        typeof hostCheck.LogConfig.Config['max-size'] !== 'string' ||
        typeof hostCheck.LogConfig.Config['max-file'] !== 'string'
    ) {
        return fail(
            'LogConfig',
            'Task container logs must use a bounded json-file driver'
        )
    }
    if (
        spec.Labels['deployer.managed_reason'] !== 'runtime_app_child' ||
        spec.Labels['deployer.child'] !== 'true'
    ) {
        return fail(
            'Labels',
            'Task container must carry the runtime-app child ownership labels'
        )
    }
    if (
        !spec.name.startsWith('deployer-app-job-') ||
        spec.WorkingDir.length === 0
    ) {
        return fail(
            'Name',
            'Task container name and working directory are invalid'
        )
    }
    return { ok: true }
}

export type RuntimeAdminJobSpecBuild =
    | {
          readonly ok: true
          readonly spec: RuntimeAdminJobDockerSpec
          /** Docker create payload: the top-level seccomp marker is not a Docker field. */
          readonly dockerSpec: Record<string, unknown>
      }
    | {
          readonly ok: false
          readonly code: 'invalid_job_payload' | 'hardening_not_applied'
          readonly message: string
      }

/** Build the only Docker spec shape this agent will ever run for a remote task. */
export function buildRuntimeAdminJobSpec(
    payload: RuntimeAdminJobPayload,
    taskId: string
): RuntimeAdminJobSpecBuild {
    if (!DIGEST_IMAGE_PATTERN.test(payload.image)) {
        return {
            ok: false,
            code: 'invalid_job_payload',
            message: 'Task image must be pinned by sha256 digest',
        }
    }
    const user = `${String(payload.hardening.runAsUid)}:${String(payload.hardening.runAsGid)}`
    const spec: RuntimeAdminJobDockerSpec = {
        name: `deployer-app-job-${taskId}`,
        Image: payload.image,
        Cmd: [...payload.command],
        Env: Object.entries(payload.env ?? {}).map(
            ([key, value]) => `${key}=${value}`
        ),
        Labels: {
            ...payload.ownershipLabels,
            'deployer.managed_reason': 'runtime_app_child',
            'deployer.child': 'true',
        },
        User: user,
        WorkingDir: '/app',
        seccompProfile: 'RuntimeDefault',
        HostConfig: {
            NetworkMode: payload.networkMode ?? 'none',
            CapDrop: ['ALL'],
            CapAdd: [],
            SecurityOpt: ['no-new-privileges=true'],
            ReadonlyRootfs: true,
            Tmpfs: { '/tmp': RUNTIME_ADMIN_JOB_TMPFS_TMP },
            PidsLimit: payload.hardening.pidsLimit,
            Memory: payload.hardening.memoryBytes,
            MemorySwap: payload.hardening.memoryBytes,
            NanoCpus: payload.hardening.nanoCpus,
            Privileged: false,
            PublishAllPorts: false,
            PortBindings: {},
            LogConfig: RUNTIME_ADMIN_JOB_LOG_CONFIG,
        },
    }
    const verified = verifyRuntimeAdminJobSpecHardening(spec)
    if (!verified.ok) {
        return {
            ok: false,
            code: 'hardening_not_applied',
            message: verified.message,
        }
    }
    const { seccompProfile: _seccompProfile, ...dockerSpec } = spec
    return {
        ok: true,
        spec,
        dockerSpec: dockerSpec as unknown as Record<string, unknown>,
    }
}

function canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonicalize)
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(record).sort()) {
            const child = record[key]
            if (child !== undefined) sorted[key] = canonicalize(child)
        }
        return sorted
    }
    return value
}

/** Stable request hash for idempotency: same node and payload => same hash. */
export function runtimeAdminJobRequestHash(input: {
    readonly nodeId: string
    readonly payload: RuntimeAdminJobPayload
}): string {
    return createHash('sha256')
        .update(
            JSON.stringify(
                canonicalize({
                    nodeId: input.nodeId,
                    payload: input.payload,
                })
            ),
            'utf8'
        )
        .digest('hex')
}

/** Remove credential-shaped tokens and bound a message before returning it. */
export function sanitizeRuntimeAdminJobMessage(
    value: string,
    maxLength = 200
): string {
    const redacted = value
        .split('\u0000')
        .join('')
        .replace(
            /\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|authorization)[A-Za-z0-9_.-]*\s*[=:]\s*)\S+/gi,
            '$1[REDACTED]'
        )
        .replace(/\b(Bearer)\s+\S+/gi, '$1 [REDACTED]')
    return redacted.slice(0, maxLength)
}
