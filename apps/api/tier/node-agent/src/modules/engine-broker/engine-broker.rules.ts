import { createHash } from 'node:crypto'

import {
    ENGINE_BROKER_CAPABILITIES,
    ENGINE_BROKER_VERBS,
    engineBrokerRequestSchema,
    isAllowlistedEngineBrokerCommand,
    type EngineBrokerCapability,
    type EngineBrokerContainerLogSummary,
    type EngineBrokerContainerSummary,
    type EngineBrokerCreateContainerRequest,
    type EngineBrokerExecResult,
    type EngineBrokerLogsResult,
    type EngineBrokerNetworkSummary,
    type EngineBrokerRequest,
    type EngineBrokerSwarmServiceSummary,
    type EngineBrokerSwarmTaskSummary,
    type EngineBrokerVerb,
} from '@deployer/node-agent-contracts/node/engine-broker'

import type {
    ContainerExecResult,
    ContainerLogSummary,
    ContainerSummary,
    DockerNetworkSummary,
    SwarmServiceSummary,
    SwarmTaskSummary,
} from '../../network/doors/docker-engine/docker-engine'
import type { LogFrame } from '../../network/doors/log-frames/log-frames'

export const ENGINE_BROKER_CAPABILITY_VERBS: Readonly<
    Record<EngineBrokerCapability, readonly EngineBrokerVerb[]>
> = Object.freeze({
    'containers.read': ['inspectContainer', 'listContainers'],
    'containers.lifecycle': [
        'createContainer',
        'startContainer',
        'removeContainer',
    ],
    'containers.exec': ['exec'],
    'containers.logs': ['logs'],
    'images.read': ['imageExists'],
    'images.pull': ['pullImage'],
    'networks.read': ['networkExists', 'listNetworks'],
    'swarm.read': ['swarmNodeId', 'listServices', 'listTasks'],
})

export const ENGINE_BROKER_MAX_CONTAINERS = 1_000
export const ENGINE_BROKER_MAX_NETWORKS = 256
export const ENGINE_BROKER_MAX_SERVICES = 1_000
export const ENGINE_BROKER_MAX_TASKS = 2_000
export const ENGINE_BROKER_MAX_LABELS = 32
export const ENGINE_BROKER_MAX_LABEL_KEY = 256
export const ENGINE_BROKER_MAX_LABEL_VALUE = 2_048
export const ENGINE_BROKER_MAX_PORTS = 128
export const ENGINE_BROKER_MAX_ADDRESSES = 64
export const ENGINE_BROKER_MAX_LOGS_BYTES = 65_536
export const ENGINE_BROKER_MAX_EXEC_BYTES = 16_384
export const ENGINE_BROKER_MAX_EXEC_TIMEOUT_MS = 30_000
export const ENGINE_BROKER_DEFAULT_EXEC_TIMEOUT_MS = 5_000
export const ENGINE_BROKER_DEFAULT_LOG_TAIL = 200
export const ENGINE_BROKER_DEFAULT_LOG_BYTES = 16_384
export const ENGINE_BROKER_TMPFS_TMP = 'rw,noexec,nosuid,nodev,size=64m'
export const ENGINE_BROKER_LOG_CONFIG = {
    Type: 'json-file' as const,
    Config: {
        'max-size': '10m',
        'max-file': '3',
    },
}

const DIGEST_IMAGE_PATTERN = /^[^\s@]+@sha256:[0-9a-f]{64}$/
const RESOURCE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/
const NETWORK_MODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const FORBIDDEN_NETWORK_MODES = new Set(['host', 'bridge', 'default'])
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function isEngineBrokerCapability(
    value: unknown
): value is EngineBrokerCapability {
    return (
        typeof value === 'string' &&
        (ENGINE_BROKER_CAPABILITIES as readonly string[]).includes(value)
    )
}

export function isEngineBrokerVerb(value: unknown): value is EngineBrokerVerb {
    return (
        typeof value === 'string' &&
        (ENGINE_BROKER_VERBS as readonly string[]).includes(value)
    )
}

export function verbsForCapability(
    capability: EngineBrokerCapability
): readonly EngineBrokerVerb[] {
    return ENGINE_BROKER_CAPABILITY_VERBS[capability]
}

export type EngineBrokerValidationFailure = {
    readonly ok: false
    readonly code: 'unknown_verb' | 'unsupported_verb' | 'invalid_request'
    readonly capability: string
    readonly verb: string
    readonly reason: string
}

export type EngineBrokerValidationResult =
    | { readonly ok: true; readonly request: EngineBrokerRequest }
    | EngineBrokerValidationFailure

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

export function safeEngineBrokerLabel(
    value: unknown,
    fallback: string,
    maxLength: number
): string {
    if (typeof value !== 'string') return fallback
    const cleaned = value.replace(/\0/g, '').trim()
    if (cleaned.length === 0) return fallback
    return cleaned.slice(0, maxLength)
}

function failure(
    code: EngineBrokerValidationFailure['code'],
    capability: string,
    verb: string,
    reason: string
): EngineBrokerValidationFailure {
    return {
        ok: false,
        code,
        capability,
        verb,
        reason: reason.slice(0, 256),
    }
}

function containsSocketReference(
    value: unknown,
    seen: WeakSet<object>,
    depth: number
): boolean {
    if (depth > 12) return false
    if (typeof value === 'string') {
        return value.toLowerCase().includes('docker.sock')
    }
    if (typeof value !== 'object' || value === null) return false
    if (seen.has(value)) return false
    seen.add(value)
    if (Array.isArray(value)) {
        return value.some((entry) =>
            containsSocketReference(entry, seen, depth + 1)
        )
    }
    for (const [key, child] of Object.entries(value)) {
        if (key.toLowerCase().includes('docker.sock')) return true
        if (containsSocketReference(child, seen, depth + 1)) return true
    }
    return false
}

export function containsEngineBrokerSocketReference(input: unknown): boolean {
    return containsSocketReference(input, new WeakSet(), 0)
}

function zodIssueReason(error: {
    readonly issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly message: string
    }[]
}): string {
    const issue = error.issues[0]
    if (issue === undefined) return 'Invalid engine broker request'
    const path = issue.path.map(String).join('.')
    return `Invalid engine broker request${path.length > 0 ? ` (${path})` : ''}: ${issue.message}`
}

export function validateEngineBrokerRequest(
    input: unknown
): EngineBrokerValidationResult {
    if (!isRecord(input)) {
        return failure(
            'invalid_request',
            'unknown',
            'unknown',
            'Engine broker request must be an object'
        )
    }
    const capabilityLabel = safeEngineBrokerLabel(
        input.capability,
        'unknown',
        128
    )
    const verbLabel = safeEngineBrokerLabel(input.verb, 'unknown', 64)
    if (!isEngineBrokerVerb(input.verb)) {
        return failure(
            'unknown_verb',
            capabilityLabel,
            verbLabel,
            `Unknown engine broker verb '${verbLabel}'`
        )
    }
    if (!isEngineBrokerCapability(input.capability)) {
        return failure(
            'invalid_request',
            capabilityLabel,
            verbLabel,
            `Unsupported engine broker capability '${capabilityLabel}'`
        )
    }
    const capability = input.capability
    const verb = input.verb
    if (!ENGINE_BROKER_CAPABILITY_VERBS[capability].includes(verb)) {
        return failure(
            'unsupported_verb',
            capability,
            verb,
            `Verb '${verb}' is not allowed for capability '${capability}'`
        )
    }
    if (containsEngineBrokerSocketReference(input)) {
        return failure(
            'invalid_request',
            capability,
            verb,
            'Docker socket references are not allowed in engine broker requests'
        )
    }
    const parsed = engineBrokerRequestSchema.safeParse(input)
    if (!parsed.success) {
        return failure(
            'invalid_request',
            capability,
            verb,
            zodIssueReason(parsed.error)
        )
    }
    const request = parsed.data
    if (
        request.verb === 'exec' &&
        !isAllowlistedEngineBrokerCommand(request.command)
    ) {
        return failure(
            'invalid_request',
            capability,
            verb,
            'Exec command is not allowlisted'
        )
    }
    if (request.verb === 'createContainer') {
        const built = buildEngineBrokerContainerSpec(request)
        if (!built.ok) {
            return failure(
                'invalid_request',
                capability,
                verb,
                `${built.field}: ${built.message}`
            )
        }
    }
    return { ok: true, request }
}

function canonicalize(
    value: unknown,
    seen: WeakSet<object>,
    depth: number
): unknown {
    if (depth > 12) return '[depth]'
    if (value === null || value === undefined) return value
    if (typeof value === 'bigint') return value.toString()
    if (typeof value !== 'object') {
        if (
            typeof value === 'string' ||
            typeof value === 'number' ||
            typeof value === 'boolean'
        ) {
            return value
        }
        if (typeof value === 'symbol') return value.toString()
        if (typeof value === 'function') return '[function]'
        return '[unknown]'
    }
    if (seen.has(value)) return '[cycle]'
    seen.add(value)
    if (Array.isArray(value)) {
        const out = value.map((entry) => canonicalize(entry, seen, depth + 1))
        seen.delete(value)
        return out
    }
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
        const child = record[key]
        if (child === undefined) continue
        sorted[key] = canonicalize(child, seen, depth + 1)
    }
    seen.delete(value)
    return sorted
}

export function engineBrokerRequestHash(input: unknown): string {
    const canonical = canonicalize(input, new WeakSet(), 0)
    const serialized: unknown = JSON.stringify(canonical)
    return createHash('sha256')
        .update(typeof serialized === 'string' ? serialized : 'null', 'utf8')
        .digest('hex')
}

export type EngineBrokerContainerSpec = {
    readonly name: string
    readonly Image: string
    readonly Cmd: readonly string[]
    readonly Env: readonly string[]
    readonly Labels: Readonly<Record<string, string>>
    readonly User: string
    readonly WorkingDir: string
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

export type EngineBrokerHardeningCheck =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly field: string
          readonly message: string
      }

const hardeningFailure = (
    field: string,
    message: string
): EngineBrokerHardeningCheck => ({ ok: false, field, message })

export function verifyEngineBrokerContainerSpec(
    spec: EngineBrokerContainerSpec
): EngineBrokerHardeningCheck {
    if (!DIGEST_IMAGE_PATTERN.test(spec.Image)) {
        return hardeningFailure(
            'image',
            'Container image must be pinned by sha256 digest'
        )
    }
    if (!RESOURCE_NAME_PATTERN.test(spec.name) || spec.name.length > 128) {
        return hardeningFailure('name', 'Container name is invalid')
    }
    if (
        spec.Cmd.length < 1 ||
        spec.Cmd.length > 64 ||
        spec.Cmd.some((arg) => arg.length === 0 || arg.length > 4096)
    ) {
        return hardeningFailure(
            'command',
            'Container command must contain 1 to 64 bounded args'
        )
    }
    const user = /^(\d+):(\d+)$/.exec(spec.User)
    if (user === null) {
        return hardeningFailure(
            'user',
            'Container must run as a numeric non-root uid/gid'
        )
    }
    const uid = Number(user[1])
    const gid = Number(user[2])
    if (
        !Number.isSafeInteger(uid) ||
        !Number.isSafeInteger(gid) ||
        uid < 1 ||
        gid < 1
    ) {
        return hardeningFailure(
            'user',
            'Container must run as a non-root uid/gid'
        )
    }
    const host = spec.HostConfig
    const hostCheck = host as unknown as {
        readonly Privileged: unknown
        readonly ReadonlyRootfs: unknown
        readonly PublishAllPorts: unknown
        readonly LogConfig: {
            readonly Type: unknown
            readonly Config: Readonly<Record<string, unknown>>
        }
    }
    if (hostCheck.Privileged !== false) {
        return hardeningFailure(
            'privileged',
            'Container must not be privileged'
        )
    }
    if (hostCheck.ReadonlyRootfs !== true) {
        return hardeningFailure(
            'readonlyRootfs',
            'Container root filesystem must be read-only'
        )
    }
    if (!host.CapDrop.includes('ALL')) {
        return hardeningFailure(
            'capDrop',
            'Container must drop ALL capabilities'
        )
    }
    if (host.CapAdd.length > 0) {
        return hardeningFailure('capAdd', 'Container must not add capabilities')
    }
    if (!host.SecurityOpt.includes('no-new-privileges=true')) {
        return hardeningFailure(
            'securityOpt',
            'Container must set no-new-privileges'
        )
    }
    if (
        !Number.isInteger(host.PidsLimit) ||
        host.PidsLimit < 1 ||
        host.PidsLimit > 65_536
    ) {
        return hardeningFailure('pidsLimit', 'Container pids limit is invalid')
    }
    if (
        !Number.isInteger(host.Memory) ||
        host.Memory < 1 ||
        host.Memory > 1_099_511_627_776 ||
        host.MemorySwap !== host.Memory
    ) {
        return hardeningFailure(
            'memoryBytes',
            'Container memory must be bounded and memory swap equal'
        )
    }
    if (
        !Number.isInteger(host.NanoCpus) ||
        host.NanoCpus < 1 ||
        host.NanoCpus > 64_000_000_000
    ) {
        return hardeningFailure('nanoCpus', 'Container nanoCpus is invalid')
    }
    if (
        !NETWORK_MODE_PATTERN.test(host.NetworkMode) ||
        FORBIDDEN_NETWORK_MODES.has(host.NetworkMode)
    ) {
        return hardeningFailure(
            'networkMode',
            'Container must not use host, bridge or default networking'
        )
    }
    const hostRecord = host as unknown as Record<string, unknown>
    if (
        ('Binds' in hostRecord &&
            Array.isArray(hostRecord.Binds) &&
            hostRecord.Binds.length > 0) ||
        ('Mounts' in hostRecord &&
            Array.isArray(hostRecord.Mounts) &&
            hostRecord.Mounts.length > 0)
    ) {
        return hardeningFailure(
            'mounts',
            'Container must not mount host paths or sockets'
        )
    }
    if (
        hostCheck.PublishAllPorts !== false ||
        Object.keys(host.PortBindings).length > 0
    ) {
        return hardeningFailure('ports', 'Container must not publish ports')
    }
    const tmp = host.Tmpfs['/tmp']
    if (
        typeof tmp !== 'string' ||
        !tmp.includes('noexec') ||
        !tmp.includes('nosuid') ||
        !tmp.includes('nodev') ||
        !/size=\d+m/.test(tmp)
    ) {
        return hardeningFailure('tmpfs', 'Container /tmp tmpfs must be bounded')
    }
    if (
        hostCheck.LogConfig.Type !== 'json-file' ||
        typeof hostCheck.LogConfig.Config['max-size'] !== 'string' ||
        typeof hostCheck.LogConfig.Config['max-file'] !== 'string'
    ) {
        return hardeningFailure(
            'logConfig',
            'Container logs must use a bounded json-file driver'
        )
    }
    return { ok: true }
}

export type EngineBrokerSpecBuild =
    | {
          readonly ok: true
          readonly spec: EngineBrokerContainerSpec
      }
    | {
          readonly ok: false
          readonly field: string
          readonly message: string
      }

export function buildEngineBrokerContainerSpec(
    input: EngineBrokerCreateContainerRequest
): EngineBrokerSpecBuild {
    if (!DIGEST_IMAGE_PATTERN.test(input.image)) {
        return {
            ok: false,
            field: 'image',
            message: 'Container image must be pinned by sha256 digest',
        }
    }
    if (!RESOURCE_NAME_PATTERN.test(input.name) || input.name.length > 128) {
        return {
            ok: false,
            field: 'name',
            message: 'Container name is invalid',
        }
    }
    if (
        !Number.isSafeInteger(input.user.uid) ||
        input.user.uid < 1 ||
        input.user.uid > 2_147_483_647 ||
        !Number.isSafeInteger(input.user.gid) ||
        input.user.gid < 1 ||
        input.user.gid > 2_147_483_647
    ) {
        return {
            ok: false,
            field: 'user',
            message: 'Container must run as a non-root numeric uid/gid',
        }
    }
    const envEntries = Object.entries(input.env ?? {})
    if (envEntries.length > 64) {
        return {
            ok: false,
            field: 'env',
            message: 'At most 64 environment entries are allowed',
        }
    }
    for (const [key, value] of envEntries) {
        if (
            !ENV_KEY_PATTERN.test(key) ||
            key.length > 128 ||
            value.length > 8192 ||
            value.includes('\0') ||
            value.toLowerCase().includes('docker.sock')
        ) {
            return {
                ok: false,
                field: 'env',
                message: 'Environment entry is invalid',
            }
        }
    }
    const labels = input.labels ?? {}
    if (Object.keys(labels).length > 32) {
        return {
            ok: false,
            field: 'labels',
            message: 'At most 32 labels are allowed',
        }
    }
    for (const [key, value] of Object.entries(labels)) {
        if (
            key.length === 0 ||
            key.length > 256 ||
            value.length > 2048 ||
            key.toLowerCase().includes('docker.sock') ||
            value.toLowerCase().includes('docker.sock')
        ) {
            return {
                ok: false,
                field: 'labels',
                message: 'Label entry is invalid',
            }
        }
    }
    if (
        !Number.isInteger(input.pidsLimit) ||
        input.pidsLimit < 1 ||
        input.pidsLimit > 65_536
    ) {
        return {
            ok: false,
            field: 'pidsLimit',
            message: 'Container pids limit is invalid',
        }
    }
    if (
        !Number.isInteger(input.memoryBytes) ||
        input.memoryBytes < 1 ||
        input.memoryBytes > 1_099_511_627_776
    ) {
        return {
            ok: false,
            field: 'memoryBytes',
            message: 'Container memory is invalid',
        }
    }
    if (
        !Number.isInteger(input.nanoCpus) ||
        input.nanoCpus < 1 ||
        input.nanoCpus > 64_000_000_000
    ) {
        return {
            ok: false,
            field: 'nanoCpus',
            message: 'Container nanoCpus is invalid',
        }
    }
    const networkMode = input.networkMode ?? 'none'
    if (
        !NETWORK_MODE_PATTERN.test(networkMode) ||
        FORBIDDEN_NETWORK_MODES.has(networkMode)
    ) {
        return {
            ok: false,
            field: 'networkMode',
            message: 'Unsafe network mode',
        }
    }
    const spec: EngineBrokerContainerSpec = {
        name: input.name,
        Image: input.image,
        Cmd: [...input.command],
        Env: envEntries.map(([key, value]) => `${key}=${value}`),
        Labels: { ...labels },
        User: `${String(input.user.uid)}:${String(input.user.gid)}`,
        WorkingDir: '/app',
        HostConfig: {
            NetworkMode: networkMode,
            CapDrop: ['ALL'],
            CapAdd: [],
            SecurityOpt: ['no-new-privileges=true'],
            ReadonlyRootfs: true,
            Tmpfs: { '/tmp': ENGINE_BROKER_TMPFS_TMP },
            PidsLimit: input.pidsLimit,
            Memory: input.memoryBytes,
            MemorySwap: input.memoryBytes,
            NanoCpus: input.nanoCpus,
            Privileged: false,
            PublishAllPorts: false,
            PortBindings: {},
            LogConfig: ENGINE_BROKER_LOG_CONFIG,
        },
    }
    const verified = verifyEngineBrokerContainerSpec(spec)
    if (!verified.ok) {
        return {
            ok: false,
            field: verified.field,
            message: verified.message,
        }
    }
    return { ok: true, spec }
}

function clip(value: string, maxLength: number): string {
    return value.replace(/\0/g, '').slice(0, maxLength)
}

export function boundEngineBrokerLabels(
    labels: Readonly<Record<string, string>>
): Record<string, string> {
    const bound: Record<string, string> = {}
    for (const [key, value] of Object.entries(labels).slice(
        0,
        ENGINE_BROKER_MAX_LABELS
    )) {
        const safeKey = clip(key, ENGINE_BROKER_MAX_LABEL_KEY)
        if (safeKey.length === 0) continue
        bound[safeKey] = clip(value, ENGINE_BROKER_MAX_LABEL_VALUE)
    }
    return bound
}

function boundAddresses(
    addresses: Readonly<Record<string, readonly string[]>>
): Record<string, string[]> {
    const bound: Record<string, string[]> = {}
    for (const [network, list] of Object.entries(addresses).slice(0, 64)) {
        const key = clip(network, 256)
        if (key.length === 0) continue
        bound[key] = list
            .slice(0, ENGINE_BROKER_MAX_ADDRESSES)
            .map((address) => clip(address, 64))
            .filter((address) => address.length > 0)
    }
    return bound
}

export function boundEngineBrokerContainerSummary(
    summary: ContainerSummary
): EngineBrokerContainerSummary {
    return {
        id: clip(summary.id, 256) || 'unknown',
        running: summary.running,
        labels: boundEngineBrokerLabels(summary.labels),
        networks: summary.networks
            .slice(0, 64)
            .map((network) => clip(network, 256))
            .filter((network) => network.length > 0),
        networkAddresses: boundAddresses(summary.networkAddresses),
        publishedPorts: summary.publishedPorts
            .slice(0, ENGINE_BROKER_MAX_PORTS)
            .map((port) => clip(port, 128))
            .filter((port) => port.length > 0),
        health: summary.health,
        healthcheckCommand:
            summary.healthcheckCommand === null
                ? null
                : clip(summary.healthcheckCommand, 4096),
        healthLog:
            summary.healthLog === null
                ? null
                : {
                      start:
                          summary.healthLog.start === null
                              ? null
                              : clip(summary.healthLog.start, 128),
                      end:
                          summary.healthLog.end === null
                              ? null
                              : clip(summary.healthLog.end, 128),
                      exitCode: summary.healthLog.exitCode,
                  },
    }
}

export function boundEngineBrokerContainers(
    containers: readonly ContainerLogSummary[]
): EngineBrokerContainerLogSummary[] {
    return containers
        .slice(0, ENGINE_BROKER_MAX_CONTAINERS)
        .map((container) => ({
            id: clip(container.id, 256) || 'unknown',
            names: container.names
                .slice(0, 16)
                .map((name) => clip(name, 256))
                .filter((name) => name.length > 0),
            labels: boundEngineBrokerLabels(container.labels),
            running: container.running,
        }))
}

export function boundEngineBrokerNetworks(
    networks: readonly DockerNetworkSummary[]
): EngineBrokerNetworkSummary[] {
    return networks.slice(0, ENGINE_BROKER_MAX_NETWORKS).map((network) => ({
        id: clip(network.id, 256) || 'unknown',
        name: clip(network.name, 256),
        driver: clip(network.driver, 128),
        internal: network.internal,
        labels: boundEngineBrokerLabels(network.labels),
        subnets: network.subnets
            .slice(0, 64)
            .map((subnet) => clip(subnet, 128))
            .filter((subnet) => subnet.length > 0),
    }))
}

export function boundEngineBrokerServices(
    services: readonly SwarmServiceSummary[]
): EngineBrokerSwarmServiceSummary[] {
    return services.slice(0, ENGINE_BROKER_MAX_SERVICES).map((service) => ({
        id: clip(service.id, 256) || 'unknown',
        name: clip(service.name, 256),
        labels: boundEngineBrokerLabels(service.labels),
        containerLabels: boundEngineBrokerLabels(service.containerLabels),
    }))
}

export function boundEngineBrokerTasks(
    tasks: readonly SwarmTaskSummary[]
): EngineBrokerSwarmTaskSummary[] {
    return tasks.slice(0, ENGINE_BROKER_MAX_TASKS).map((task) => ({
        id: clip(task.id, 256) || 'unknown',
        serviceId: clip(task.serviceId, 256),
        nodeId: task.nodeId === null ? null : clip(task.nodeId, 256),
        desiredState:
            task.desiredState === null ? null : clip(task.desiredState, 128),
        state: task.state === null ? null : clip(task.state, 128),
        labels: boundEngineBrokerLabels(task.labels),
        networkAddresses: boundAddresses(task.networkAddresses),
    }))
}

export function truncateEngineBrokerUtf8(
    value: string,
    maxBytes: number
): {
    readonly value: string
    readonly bytes: number
    readonly truncated: boolean
} {
    const limit = Math.max(0, Math.trunc(maxBytes))
    const buffer = Buffer.from(value, 'utf8')
    if (buffer.length <= limit) {
        return { value, bytes: buffer.length, truncated: false }
    }
    let output = buffer.subarray(0, limit).toString('utf8')
    while (output.length > 0 && Buffer.byteLength(output, 'utf8') > limit) {
        output = output.slice(0, -1)
    }
    return {
        value: output,
        bytes: Buffer.byteLength(output, 'utf8'),
        truncated: true,
    }
}

export function boundEngineBrokerExecResult(
    result: ContainerExecResult,
    maxOutputBytes: number
): EngineBrokerExecResult {
    const bounded = truncateEngineBrokerUtf8(result.output, maxOutputBytes)
    const exitCode =
        typeof result.exitCode === 'number' && Number.isInteger(result.exitCode)
            ? Math.max(-2_147_483_648, Math.min(2_147_483_647, result.exitCode))
            : null
    return {
        exitCode,
        output: bounded.value,
        timedOut: result.timedOut,
        truncated: bounded.truncated,
    }
}

export async function boundEngineBrokerLogOutput(
    frames: AsyncIterable<LogFrame>,
    maxBytes: number,
    signal?: AbortSignal
): Promise<EngineBrokerLogsResult> {
    signal?.throwIfAborted()
    const limit = Math.max(1, Math.min(maxBytes, ENGINE_BROKER_MAX_LOGS_BYTES))
    let output = ''
    let bytes = 0
    let truncated = false
    let first = true
    for await (const frame of frames) {
        signal?.throwIfAborted()
        const chunk = first ? frame.line : `\n${frame.line}`
        const chunkBytes = Buffer.byteLength(chunk, 'utf8')
        if (bytes + chunkBytes > limit) {
            const room = limit - bytes
            if (room > 0) {
                output += truncateEngineBrokerUtf8(chunk, room).value
            }
            truncated = true
            break
        }
        output += chunk
        bytes += chunkBytes
        first = false
    }
    signal?.throwIfAborted()
    const bounded = truncateEngineBrokerUtf8(output, limit)
    return {
        output: bounded.value,
        bytes: bounded.bytes,
        truncated: truncated || bounded.truncated,
    }
}

/** Remove credential-shaped tokens and control characters, then bound a message. */
export function sanitizeEngineBrokerMessage(
    value: string,
    maxLength = 200
): string {
    const cleaned = Array.from(value, (char) => {
        const code = char.charCodeAt(0)
        return code <= 0x1f || code === 0x7f ? ' ' : char
    }).join('')
    const redacted = cleaned
        .replace(
            /\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|authorization)[A-Za-z0-9_.-]*\s*[=:]\s*)\S+/gi,
            '$1[REDACTED]'
        )
        .replace(/\b(Bearer)\s+\S+/gi, '$1 [REDACTED]')
    return redacted.slice(0, maxLength)
}
