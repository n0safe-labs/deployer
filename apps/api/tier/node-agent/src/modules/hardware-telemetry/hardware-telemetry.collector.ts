import { Context, Effect } from 'effect'

import {
    createRealHardwareTelemetryReader,
    type HardwareTelemetryReader,
} from './hardware-telemetry.reader'
import {
    HARDWARE_TELEMETRY_MAX_REDACTED_FIELDS,
    type HardwareTelemetryCpu,
    type HardwareTelemetryDiskDevice,
    type HardwareTelemetryDisks,
    type HardwareTelemetryFacts,
    type HardwareTelemetryGpuDevice,
    type HardwareTelemetryGpus,
    type HardwareTelemetryMemory,
    type HardwareTelemetryNetwork,
    type HardwareTelemetryNetworkInterface,
    type HardwareTelemetryOs,
} from './hardware-telemetry.types'

const MAX_SAFE_BYTES = Number.MAX_SAFE_INTEGER
const MAX_MOUNTS = 16
const MAX_INTERFACES = 32
const MAX_ADDRESSES = 16
const MAX_GPU_DEVICES = 16
const MAX_TEXT_DEPTH = 32

const SENSITIVE_KEY =
    /(api[-_]?key|token|secret|password|passwd|authorization|cookie|private[-_]?key|credential|^env$|environment|session)/i

const PSEUDO_FILESYSTEMS = new Set([
    'proc',
    'sysfs',
    'devtmpfs',
    'devpts',
    'cgroup',
    'cgroup2',
    'securityfs',
    'debugfs',
    'tracefs',
    'pstore',
    'bpf',
    'mqueue',
    'hugetlbfs',
    'autofs',
    'configfs',
    'fusectl',
    'binfmt_misc',
    'nsfs',
    'rpc_pipefs',
    'squashfs',
])

export function boundedText(value: unknown, maxLength: number): string | null {
    if (typeof value !== 'string') return null
    const cleaned = Array.from(value)
        .map((char) => {
            const code = char.codePointAt(0) ?? 0
            return code <= 0x1f || code === 0x7f ? ' ' : char
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
    if (cleaned.length === 0) return null
    return cleaned.slice(0, maxLength)
}

export function boundedBytes(value: unknown): number | null {
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || value < 0 || value > MAX_SAFE_BYTES)
            return null
        return Math.floor(value)
    }
    if (typeof value === 'bigint') {
        if (value < 0n || value > BigInt(MAX_SAFE_BYTES)) return null
        return Number(value)
    }
    return null
}

export function boundedCount(value: unknown, max = 4096): number | null {
    if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > max
    ) {
        return null
    }
    return Math.floor(value)
}

const errorText = (cause: unknown): string => {
    const text = cause instanceof Error ? cause.message : String(cause)
    return text.length > 200 ? `${text.slice(0, 199)}…` : text
}

/** Remove any secret-bearing key from an object-shaped facts value and record paths. */
export function redactHardwareTelemetryFields(value: unknown): {
    readonly value: unknown
    readonly redactedFields: string[]
} {
    const redacted: string[] = []
    const visit = (
        entry: unknown,
        path: string,
        depth: number,
        seen: WeakSet<object>
    ): unknown => {
        if (depth > MAX_TEXT_DEPTH) return null
        if (Array.isArray(entry)) {
            if (seen.has(entry)) return null
            seen.add(entry)
            return entry.map((item, index) =>
                visit(item, `${path}[${String(index)}]`, depth + 1, seen)
            )
        }
        if (entry !== null && typeof entry === 'object') {
            if (seen.has(entry)) return null
            seen.add(entry)
            const output: Record<string, unknown> = {}
            for (const [key, item] of Object.entries(
                entry as Record<string, unknown>
            )) {
                const childPath = path === '' ? key : `${path}.${key}`
                if (SENSITIVE_KEY.test(key)) {
                    if (
                        redacted.length <
                            HARDWARE_TELEMETRY_MAX_REDACTED_FIELDS &&
                        !redacted.includes(childPath)
                    ) {
                        redacted.push(childPath)
                    }
                    continue
                }
                output[key] = visit(item, childPath, depth + 1, seen)
            }
            return output
        }
        return entry
    }
    return {
        value: visit(value, '', 0, new WeakSet()),
        redactedFields: redacted.slice(
            0,
            HARDWARE_TELEMETRY_MAX_REDACTED_FIELDS
        ),
    }
}

function parseMemAvailable(text: string): number | null {
    const match = /^MemAvailable:\s+(\d+)\s+kB$/im.exec(text)
    if (match === null) return null
    const kib = Number(match[1])
    return Number.isFinite(kib) && kib >= 0 ? kib * 1024 : null
}

function parsePhysicalCpuCount(text: string): number | null {
    const pairs = new Set<string>()
    let physicalId: string | null = null
    let coreId: string | null = null
    for (const line of text.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') {
            if (physicalId !== null && coreId !== null) {
                pairs.add(`${physicalId}:${coreId}`)
            }
            physicalId = null
            coreId = null
            continue
        }
        if (trimmed.startsWith('physical id')) {
            physicalId = trimmed.split(':')[1]?.trim() ?? null
        } else if (trimmed.startsWith('core id')) {
            coreId = trimmed.split(':')[1]?.trim() ?? null
        }
    }
    if (physicalId !== null && coreId !== null) {
        pairs.add(`${physicalId}:${coreId}`)
    }
    return pairs.size > 0 ? boundedCount(pairs.size) : null
}

type MountEntry = {
    readonly device: string
    readonly mountPoint: string
    readonly filesystem: string
}

function parseMounts(text: string): MountEntry[] {
    const entries: MountEntry[] = []
    for (const line of text.split('\n')) {
        const parts = line.trim().split(/\s+/)
        const device = boundedText(parts[0], 256)
        const mountPoint = boundedText(parts[1], 1024)
        const filesystem = boundedText(parts[2], 64)
        if (device === null || mountPoint === null || filesystem === null)
            continue
        if (PSEUDO_FILESYSTEMS.has(filesystem)) continue
        if (!device.startsWith('/dev/')) continue
        entries.push({ device, mountPoint, filesystem })
        if (entries.length >= MAX_MOUNTS) break
    }
    return entries
}

function parseGpuModel(text: string): string | null {
    const match = /^Model:\s*(.+)$/im.exec(text)
    return match === null ? null : boundedText(match[1], 256)
}

export type CollectHardwareTelemetryOptions = {
    readonly maxDevices?: number
}

async function collectCpu(
    reader: HardwareTelemetryReader
): Promise<HardwareTelemetryCpu> {
    let model: string | null = null
    let logicalCount: number | null = null
    let cpuListFailed = false
    try {
        const list = reader.cpus()
        model = boundedText(list[0]?.model, 256)
        logicalCount = boundedCount(list.length || null)
    } catch {
        cpuListFailed = true
    }
    let physicalCount: number | null
    try {
        physicalCount = parsePhysicalCpuCount(
            await reader.readFile('/proc/cpuinfo')
        )
    } catch {
        physicalCount = null
    }
    const missing: string[] = []
    if (model === null) missing.push('model')
    if (logicalCount === null) missing.push('logicalCount')
    if (physicalCount === null) missing.push('physicalCount')
    return {
        model,
        logicalCount,
        physicalCount,
        unavailableReason:
            cpuListFailed || missing.length > 0
                ? `CPU facts unavailable${missing.length === 0 ? '' : `: ${missing.join(', ')}`}.`
                : null,
    }
}

async function collectMemory(
    reader: HardwareTelemetryReader
): Promise<HardwareTelemetryMemory> {
    let totalBytes: number | null
    let freeBytes: number | null
    try {
        totalBytes = boundedBytes(reader.totalmem())
    } catch {
        totalBytes = null
    }
    try {
        freeBytes = boundedBytes(reader.freemem())
    } catch {
        freeBytes = null
    }
    let availableBytes: number | null = freeBytes
    try {
        const procAvailable = parseMemAvailable(
            await reader.readFile('/proc/meminfo')
        )
        if (procAvailable !== null) availableBytes = boundedBytes(procAvailable)
    } catch {
        // freemem() is still a real measured fallback.
    }
    if (
        totalBytes !== null &&
        availableBytes !== null &&
        availableBytes > totalBytes
    ) {
        availableBytes = null
    }
    const missing: string[] = []
    if (totalBytes === null) missing.push('totalBytes')
    if (availableBytes === null) missing.push('availableBytes')
    return {
        totalBytes,
        availableBytes,
        unavailableReason:
            missing.length > 0
                ? `Memory facts unavailable: ${missing.join(', ')}.`
                : null,
    }
}

async function collectDisks(
    reader: HardwareTelemetryReader
): Promise<HardwareTelemetryDisks> {
    let mounts: MountEntry[] = []
    let mountsError: string | null = null
    try {
        mounts = parseMounts(await reader.readFile('/proc/mounts'))
    } catch (cause) {
        mountsError = errorText(cause)
    }
    const entries: {
        readonly device: string
        readonly mountPoint: string
        readonly filesystem: string | null
    }[] =
        mounts.length > 0
            ? mounts
            : [{ device: '/', mountPoint: '/', filesystem: null }]
    const devices: HardwareTelemetryDiskDevice[] = []
    for (const entry of entries) {
        let totalBytes: number | null = null
        let availableBytes: number | null = null
        let usedBytes: number | null = null
        try {
            const stats = await reader.statfs(entry.mountPoint)
            const blocks = boundedBytes(stats.blocks)
            const bsize = boundedBytes(stats.bsize)
            if (blocks !== null && bsize !== null) {
                const total = boundedBytes(blocks * bsize)
                const freeRaw = stats.bavail ?? stats.bfree
                const freeBlocks = boundedBytes(freeRaw)
                const available =
                    freeBlocks === null
                        ? null
                        : boundedBytes(freeBlocks * bsize)
                totalBytes = total
                availableBytes =
                    total !== null && available !== null && available <= total
                        ? available
                        : null
                usedBytes =
                    total !== null && availableBytes !== null
                        ? boundedBytes(total - availableBytes)
                        : null
            }
        } catch {
            // Keep the mount with null usage rather than inventing zero bytes.
        }
        devices.push({
            device: entry.device,
            mountPoint: entry.mountPoint,
            filesystem: entry.filesystem,
            totalBytes,
            availableBytes,
            usedBytes,
        })
    }
    const totals = devices
        .map((device) => device.totalBytes)
        .filter((value): value is number => value !== null)
    const available = devices
        .map((device) => device.availableBytes)
        .filter((value): value is number => value !== null)
    const totalBytes =
        totals.length > 0
            ? boundedBytes(totals.reduce((sum, value) => sum + value, 0))
            : null
    const availableBytes =
        available.length > 0
            ? boundedBytes(available.reduce((sum, value) => sum + value, 0))
            : null
    return {
        devices,
        totalBytes,
        availableBytes,
        unavailableReason:
            devices.length === 0 || totalBytes === null
                ? `Disk usage facts unavailable${mountsError === null ? '' : `: ${mountsError}`}.`
                : null,
    }
}

function collectOs(reader: HardwareTelemetryReader): HardwareTelemetryOs {
    let name: string | null
    let versionText: string | null
    let kernel: string | null
    let archText: string | null
    try {
        name = boundedText(reader.platform(), 128)
    } catch {
        name = null
    }
    try {
        versionText = boundedText(reader.version(), 256)
    } catch {
        versionText = null
    }
    try {
        kernel = boundedText(reader.release(), 256)
    } catch {
        kernel = null
    }
    try {
        archText = boundedText(reader.arch(), 128)
    } catch {
        archText = null
    }
    const missing: string[] = []
    if (name === null) missing.push('name')
    if (versionText === null) missing.push('version')
    if (kernel === null) missing.push('kernel')
    if (archText === null) missing.push('arch')
    return {
        name,
        version: versionText,
        kernel,
        arch: archText,
        unavailableReason:
            missing.length > 0
                ? `OS facts unavailable: ${missing.join(', ')}.`
                : null,
    }
}

async function collectGpus(
    reader: HardwareTelemetryReader,
    maxDevices: number
): Promise<HardwareTelemetryGpus> {
    let entries: readonly string[]
    try {
        entries = await reader.readdir('/proc/driver/nvidia/gpus')
    } catch (cause) {
        return {
            available: false,
            reason: `No GPU probe source is available on this host (${errorText(cause)}); GPU facts are unknown.`,
            devices: [],
        }
    }
    if (entries.length === 0) {
        return {
            available: false,
            reason: 'No GPU devices were reported by the host GPU probe source.',
            devices: [],
        }
    }
    const devices: HardwareTelemetryGpuDevice[] = []
    for (const [index, dir] of entries
        .slice(0, Math.min(16, maxDevices))
        .entries()) {
        let name: string | null
        try {
            name = parseGpuModel(
                await reader.readFile(
                    `/proc/driver/nvidia/gpus/${dir}/information`
                )
            )
        } catch {
            name = null
        }
        devices.push({
            index,
            name,
            memoryTotalBytes: null,
        })
    }
    return {
        available: true,
        reason: 'GPU device entries were read from /proc/driver/nvidia/gpus.',
        devices,
    }
}

async function collectNetwork(
    reader: HardwareTelemetryReader
): Promise<HardwareTelemetryNetwork> {
    let raw: Readonly<
        Record<
            string,
            | readonly { address: string; mac?: string; internal: boolean }[]
            | undefined
        >
    >
    try {
        raw = reader.networkInterfaces()
    } catch (cause) {
        return {
            interfaces: [],
            unavailableReason: `Network interface facts unavailable: ${errorText(cause)}.`,
        }
    }
    const entries = Object.entries(raw)
        .filter(([name]) => name.length > 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, MAX_INTERFACES)
    const interfaces: HardwareTelemetryNetworkInterface[] = []
    for (const [rawName, addresses] of entries) {
        const name = boundedText(rawName, 64)
        if (name === null) continue
        const list = (addresses ?? []).slice(0, MAX_ADDRESSES)
        const boundedAddresses = list
            .map((entry) => boundedText(entry.address, 64))
            .filter((entry): entry is string => entry !== null)
        const mac = boundedText(
            list.find((entry) => (entry.mac ?? '').length > 0)?.mac,
            32
        )
        const internal = list.every((entry) => entry.internal)
        let up: boolean | null
        try {
            const state = (
                await reader.readFile(`/sys/class/net/${rawName}/operstate`)
            ).trim()
            up = state === 'up' ? true : state === 'down' ? false : null
        } catch {
            up = null
        }
        interfaces.push({
            name,
            addresses: boundedAddresses,
            mac,
            internal,
            up,
        })
    }
    const missing: string[] = []
    if (interfaces.length === 0) missing.push('interfaces')
    return {
        interfaces,
        unavailableReason:
            missing.length > 0
                ? 'No network interfaces were reported by the host.'
                : null,
    }
}

export async function collectHardwareTelemetry(
    reader: HardwareTelemetryReader,
    options: CollectHardwareTelemetryOptions = {}
): Promise<HardwareTelemetryFacts> {
    const maxDevices = options.maxDevices ?? MAX_GPU_DEVICES
    const [cpu, memory, disks, gpus, network] = await Promise.all([
        collectCpu(reader),
        collectMemory(reader),
        collectDisks(reader),
        collectGpus(reader, maxDevices),
        collectNetwork(reader),
    ])
    const os = collectOs(reader)
    const rawFacts = {
        cpu,
        memory,
        disks,
        os,
        gpus,
        network,
        redactedFields: [] as string[],
    }
    const sanitized = redactHardwareTelemetryFields(rawFacts)
    const facts = sanitized.value as Omit<
        HardwareTelemetryFacts,
        'redactedFields'
    >
    return {
        ...facts,
        redactedFields: sanitized.redactedFields,
    }
}

export type HardwareTelemetryCollectorShape = {
    readonly collect: () => Effect.Effect<HardwareTelemetryFacts>
}

export class HardwareTelemetryCollector extends Context.Service<
    HardwareTelemetryCollector,
    HardwareTelemetryCollectorShape
>()('node-agent/HardwareTelemetryCollector') {
    static readonly live = class HardwareTelemetryCollectorImpl implements HardwareTelemetryCollectorShape {
        constructor(
            private readonly reader: HardwareTelemetryReader = createRealHardwareTelemetryReader()
        ) {}

        collect(): Effect.Effect<HardwareTelemetryFacts> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await collectHardwareTelemetry(this.reader)
                    signal.throwIfAborted()
                    return result
                },
                catch: (cause) => cause,
            }).pipe(
                Effect.catch((cause) =>
                    Effect.succeed({
                        cpu: {
                            model: null,
                            logicalCount: null,
                            physicalCount: null,
                            unavailableReason: `CPU facts unavailable: ${errorText(cause)}.`,
                        },
                        memory: {
                            totalBytes: null,
                            availableBytes: null,
                            unavailableReason: `Memory facts unavailable: ${errorText(cause)}.`,
                        },
                        disks: {
                            devices: [],
                            totalBytes: null,
                            availableBytes: null,
                            unavailableReason: `Disk usage facts unavailable: ${errorText(cause)}.`,
                        },
                        os: {
                            name: null,
                            version: null,
                            kernel: null,
                            arch: null,
                            unavailableReason: `OS facts unavailable: ${errorText(cause)}.`,
                        },
                        gpus: {
                            available: false,
                            reason: `GPU facts unavailable: ${errorText(cause)}.`,
                            devices: [],
                        },
                        network: {
                            interfaces: [],
                            unavailableReason: `Network interface facts unavailable: ${errorText(cause)}.`,
                        },
                        redactedFields: [],
                    })
                )
            )
        }
    }
}
