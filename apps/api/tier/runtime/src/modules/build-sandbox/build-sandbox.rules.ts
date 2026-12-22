import {
    createHash,
    createPrivateKey,
    createPublicKey,
    sign,
    verify,
} from 'node:crypto'

import {
    BUILD_SANDBOX_DEPENDENCY,
    BUILD_SANDBOX_EGRESS_DEPENDENCY,
    BUILD_SANDBOX_EGRESS_MANUAL_PATH,
    BUILD_SANDBOX_MANUAL_PATH,
    BuildAttestationInvalid,
    BuildEgressPolicyInvalid,
    BuildJobLeaseLost,
    BuildSandboxDispatchRefused,
    BuildWorkerCapabilityMissing,
    BuildWorkerIsolationViolation,
    BuildWorkerUnavailable,
} from './build-sandbox.errors'

export const BUILDER_MEMBER_KIND = 'builder' as const

export const BUILDER_CAPABILITY_CATALOG = [
    'buildkit-rootless',
    'attestation-sign',
    'egress-allowlist',
    'sbom',
] as const
export type BuilderCapability = (typeof BUILDER_CAPABILITY_CATALOG)[number]

export const MAX_BUILDER_CAPABILITIES = 32
export const MAX_BUILD_EGRESS_ENTRIES = 32
export const MAX_BUILD_EGRESS_PORTS = 32
export const MAX_BUILD_JOB_ATTEMPTS = 5
export const DEFAULT_BUILD_LEASE_MS = 60_000
export const MIN_BUILD_LEASE_MS = 1_000
export const MAX_BUILD_LEASE_MS = 3_600_000
export const DEFAULT_BUILD_HEARTBEAT_TIMEOUT_MS = 5 * 60_000
export const BUILD_ATTESTATION_TYPE =
    'https://deployer.dev/attestations/build/v1'

const TERMINAL_JOB_STATUSES = new Set(['succeeded', 'failed', 'cancelled'])
const CONTROL_SOCKET_PATTERN =
    /\/var\/run\/docker\.sock|docker\.sock|\/run\/deployer-node|\/run\/deployer\/|\/var\/run\/deployer\/|deployer-node[^/]*\.sock/i
const DATABASE_URL_PATTERN =
    /^(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis):\/\//i
const SENSITIVE_FIELD_PATTERN =
    /^(?:docker[._-]?host|docker[._-]?socket|control[._-]?socket|control[._-]?credentials?|database[._-]?url|db[._-]?url|platform[._-]?secret|swarm[._-]?(?:credential|join[._-]?token)|join[._-]?token|node[._-]?agent[._-]?token|node[._-]?door[._-]?credential|worker[._-]?token|admin[._-]?token|tokens?|api[._-]?key|access[._-]?key|credentials?|secrets?|password|private[._-]?key)$/i
const CONTROL_HOSTNAMES = new Set([
    'localhost',
    'host.docker.internal',
    'gateway.docker.internal',
    'docker.for.mac.host.internal',
    'kubernetes.default',
    'kubernetes.default.svc',
    'kubernetes.default.svc.cluster.local',
    'metadata',
    'metadata.google.internal',
    'instance-data',
    'deployer',
    'deployer-api',
    'deployer-runtime',
    'deployer-fleet',
    'deployer-internal',
    'api',
    'runtime',
    'fleet',
    'identity',
    'project',
    'control',
    'control-plane',
])
const METADATA_HOSTNAMES = new Set([
    'metadata',
    'metadata.google.internal',
    'instance-data',
])
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const HOSTNAME_PATTERN =
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/

function reasonOf(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    const text = String(cause).trim()
    return (text.length === 0 ? 'unknown error' : text).slice(0, 500)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function violation(
    field: string,
    reason: string
): BuildWorkerIsolationViolation {
    return new BuildWorkerIsolationViolation({
        reason,
        field,
        dependency: BUILD_SANDBOX_DEPENDENCY,
        manualPath: BUILD_SANDBOX_MANUAL_PATH,
    })
}

function egressInvalid(
    field: string,
    reason: string
): BuildEgressPolicyInvalid {
    return new BuildEgressPolicyInvalid({
        reason,
        field,
        dependency: BUILD_SANDBOX_EGRESS_DEPENDENCY,
        manualPath: BUILD_SANDBOX_EGRESS_MANUAL_PATH,
    })
}

function attestationInvalid(
    code: string,
    reason: string
): BuildAttestationInvalid {
    return new BuildAttestationInvalid({ code, reason })
}

export function normalizeBuilderCapabilities(
    input: readonly unknown[]
): readonly BuilderCapability[] {
    if (!Array.isArray(input)) {
        throw violation('capabilities', 'Builder capabilities must be an array')
    }
    if (input.length > MAX_BUILDER_CAPABILITIES) {
        throw violation(
            'capabilities',
            `Builder capabilities may contain at most ${String(MAX_BUILDER_CAPABILITIES)} entries`
        )
    }
    const normalized = new Set<BuilderCapability>()
    for (const entry of input) {
        if (typeof entry !== 'string') {
            throw violation(
                'capabilities',
                'Builder capabilities must be strings'
            )
        }
        const value = entry.trim().toLowerCase()
        if (
            !(BUILDER_CAPABILITY_CATALOG as readonly string[]).includes(value)
        ) {
            throw violation(
                'capabilities',
                `Unknown builder capability "${entry.slice(0, 80)}"`
            )
        }
        normalized.add(value as BuilderCapability)
    }
    return [...normalized].sort()
}

export type BuilderIsolationSpec = {
    readonly memberKind?: unknown
    readonly nodeId?: unknown
    readonly rootless?: unknown
    readonly runsAsRoot?: unknown
    readonly user?: unknown
    readonly uid?: unknown
    readonly runAsUser?: unknown
    readonly runAsUid?: unknown
    readonly privileged?: unknown
    readonly hostNetwork?: unknown
    readonly networkMode?: unknown
    readonly readonlyRootfs?: unknown
    readonly writableRootfs?: unknown
    readonly noNewPrivileges?: unknown
    readonly seccompProfile?: unknown
    readonly capabilitiesAdd?: unknown
    readonly addedCapabilities?: unknown
    readonly addCapabilities?: unknown
    readonly capAdd?: unknown
    readonly hostBinds?: unknown
    readonly binds?: unknown
    readonly sockets?: unknown
    readonly socketMounts?: unknown
    readonly controlSocket?: unknown
    readonly dockerSocket?: unknown
    readonly dockerHost?: unknown
    readonly dbUrl?: unknown
    readonly databaseUrl?: unknown
    readonly platformSecret?: unknown
    readonly swarmCredential?: unknown
    readonly joinToken?: unknown
    readonly controlCredentials?: unknown
    readonly credentials?: unknown
    readonly secrets?: unknown
    readonly env?: unknown
    readonly environment?: unknown
    readonly endpoint?: unknown
    readonly labels?: unknown
    readonly mounts?: unknown
    readonly [key: string]: unknown
}

function scanControlMaterial(
    value: unknown,
    path: string,
    depth: number
): void {
    if (depth > 8) return
    if (typeof value === 'string') {
        if (CONTROL_SOCKET_PATTERN.test(value)) {
            throw violation(
                path,
                `Builder isolation refuses a control socket path at ${path}`
            )
        }
        if (DATABASE_URL_PATTERN.test(value.trim())) {
            throw violation(
                path,
                `Builder isolation refuses a database URL at ${path}; builders never receive control-plane database credentials`
            )
        }
        return
    }
    if (Array.isArray(value)) {
        const entries: readonly unknown[] = value
        for (let index = 0; index < entries.length; index += 1) {
            const entry = entries[index]
            if (
                typeof entry === 'string' &&
                (path.endsWith('env') || path.endsWith('environment'))
            ) {
                const separator = entry.indexOf('=')
                if (separator > 0) {
                    const key = entry.slice(0, separator).trim()
                    const entryValue = entry.slice(separator + 1)
                    if (
                        SENSITIVE_FIELD_PATTERN.test(key) ||
                        CONTROL_SOCKET_PATTERN.test(entryValue) ||
                        DATABASE_URL_PATTERN.test(entryValue.trim())
                    ) {
                        throw violation(
                            `${path}[${String(index)}]`,
                            `Builder isolation refuses control-material environment variable "${key.slice(0, 80)}"`
                        )
                    }
                }
            }
            scanControlMaterial(entry, `${path}[${String(index)}]`, depth + 1)
        }
        return
    }
    if (!isRecord(value)) return
    for (const [key, entry] of Object.entries(value)) {
        const entryPath = path === '' ? key : `${path}.${key}`
        if (
            SENSITIVE_FIELD_PATTERN.test(key) &&
            entry !== undefined &&
            entry !== null &&
            entry !== false &&
            entry !== '' &&
            !(Array.isArray(entry) && entry.length === 0) &&
            !(isRecord(entry) && Object.keys(entry).length === 0)
        ) {
            throw violation(
                entryPath,
                `Builder isolation refuses control-plane credential or socket field "${key.slice(0, 80)}"`
            )
        }
        scanControlMaterial(entry, entryPath, depth + 1)
    }
}

function isRootUser(value: unknown): boolean {
    if (typeof value === 'number') return value === 0
    if (typeof value !== 'string') return false
    const normalized = value.trim().toLowerCase()
    return (
        normalized === '0' ||
        normalized === 'root' ||
        normalized.startsWith('0:') ||
        normalized.startsWith('root:')
    )
}

function isRootCapabilityList(value: unknown): boolean {
    return (
        Array.isArray(value) &&
        value.some(
            (entry) =>
                typeof entry === 'string' &&
                entry.trim().toUpperCase() !== '' &&
                entry.trim().toUpperCase() !== 'NONE'
        )
    )
}

/**
 * Refuse a builder registration or hardened worker spec that carries any
 * control-plane credential, socket, host escape or weakened isolation.
 */
export function assertBuilderIsolation(spec: BuilderIsolationSpec): void {
    if (!isRecord(spec)) {
        throw violation('spec', 'Builder isolation spec must be an object')
    }
    if (
        spec.memberKind !== undefined &&
        spec.memberKind !== BUILDER_MEMBER_KIND
    ) {
        throw violation(
            'memberKind',
            `Build workers must use member kind "${BUILDER_MEMBER_KIND}"`
        )
    }
    if (spec.privileged === true) {
        throw violation('privileged', 'Builder worker must not be privileged')
    }
    if (spec.hostNetwork === true || spec.networkMode === 'host') {
        throw violation(
            'networkMode',
            'Builder worker must not use host networking'
        )
    }
    if (spec.rootless === false) {
        throw violation('rootless', 'Builder worker must run rootless BuildKit')
    }
    if (spec.runsAsRoot === true) {
        throw violation('runsAsRoot', 'Builder worker must not run as root')
    }
    if (
        isRootUser(spec.user) ||
        isRootUser(spec.uid) ||
        isRootUser(spec.runAsUser) ||
        isRootUser(spec.runAsUid)
    ) {
        throw violation('user', 'Builder worker must run as a non-root user')
    }
    if (spec.readonlyRootfs === false || spec.writableRootfs === true) {
        throw violation(
            'readonlyRootfs',
            'Builder worker root filesystem must be read-only'
        )
    }
    if (spec.noNewPrivileges === false) {
        throw violation(
            'noNewPrivileges',
            'Builder worker must enable no-new-privileges'
        )
    }
    if (
        spec.seccompProfile !== undefined &&
        spec.seccompProfile !== 'RuntimeDefault'
    ) {
        throw violation(
            'seccompProfile',
            'Builder worker must use the RuntimeDefault seccomp profile'
        )
    }
    for (const field of [
        'capabilitiesAdd',
        'addedCapabilities',
        'addCapabilities',
        'capAdd',
    ] as const) {
        if (isRootCapabilityList(spec[field])) {
            throw violation(
                field,
                'Builder worker must not add Linux capabilities'
            )
        }
    }
    if (Array.isArray(spec.hostBinds) && spec.hostBinds.length > 0) {
        throw violation(
            'hostBinds',
            'Builder isolation refuses host bind mounts'
        )
    }
    if (Array.isArray(spec.binds) && spec.binds.length > 0) {
        throw violation(
            'binds',
            'Builder isolation refuses host bind mounts; use only the scoped builder data volume'
        )
    }
    for (const field of ['sockets', 'socketMounts'] as const) {
        const value = spec[field]
        if (Array.isArray(value) && value.length > 0) {
            throw violation(field, 'Builder isolation refuses socket mounts')
        }
    }
    if (spec.controlSocket === true || spec.dockerSocket === true) {
        throw violation(
            'dockerSocket',
            'Builder worker must not mount the Docker or control socket'
        )
    }
    if (Array.isArray(spec.mounts)) {
        for (const mount of spec.mounts) {
            if (!isRecord(mount)) continue
            const type = typeof mount.type === 'string' ? mount.type : ''
            const source = typeof mount.source === 'string' ? mount.source : ''
            const target =
                typeof mount.target === 'string'
                    ? mount.target
                    : typeof mount.destination === 'string'
                      ? mount.destination
                      : ''
            if (type.toLowerCase() === 'bind' || source.startsWith('/')) {
                throw violation(
                    'mounts',
                    'Builder isolation refuses host bind mounts'
                )
            }
            if (
                CONTROL_SOCKET_PATTERN.test(source) ||
                CONTROL_SOCKET_PATTERN.test(target)
            ) {
                throw violation(
                    'mounts',
                    'Builder isolation refuses control socket mounts'
                )
            }
        }
    }
    if (spec.endpoint !== undefined) {
        if (typeof spec.endpoint !== 'string' || spec.endpoint.trim() === '') {
            throw violation(
                'endpoint',
                'Builder endpoint must be a non-empty scoped builder address'
            )
        }
        if (CONTROL_SOCKET_PATTERN.test(spec.endpoint)) {
            throw violation(
                'endpoint',
                'Builder endpoint must not point at the Docker or node control socket'
            )
        }
    }
    // Any key/value anywhere in the spec that names or carries control material is refused.
    scanControlMaterial(spec, '', 0)
}

export type BuildEgressAllowEntry = {
    readonly host?: string | null
    readonly cidr?: string | null
    readonly port?: number
    readonly ports?: readonly number[]
    readonly protocol?: 'tcp' | 'udp'
}

export type BuildEgressPolicyInput = {
    readonly mode?: 'allowlist'
    readonly allowlist: readonly (BuildEgressAllowEntry | string)[]
    readonly allowPrivateRanges?: boolean
    readonly allowLoopback?: boolean
    readonly allowControlPlane?: boolean
}

export type NormalizedBuildEgressRule = {
    readonly host: string | null
    readonly cidr: string | null
    readonly ports: readonly number[]
    readonly protocol: 'tcp' | 'udp'
}

export type NormalizedBuildEgressPolicy = {
    readonly mode: 'allowlist'
    readonly allowlist: readonly NormalizedBuildEgressRule[]
    readonly allowPrivateRanges: boolean
    readonly allowLoopback: boolean
    readonly allowControlPlane: boolean
}

function parseIpv4(value: string): readonly number[] | null {
    const match = IPV4_PATTERN.exec(value)
    if (match === null) return null
    const octets = match.slice(1).map((part) => Number(part))
    if (
        octets.some(
            (octet) => !Number.isInteger(octet) || octet < 0 || octet > 255
        )
    ) {
        return null
    }
    return octets
}

function ipv4ToInt(octets: readonly number[]): number {
    return (
        (((octets[0] ?? 0) << 24) |
            ((octets[1] ?? 0) << 16) |
            ((octets[2] ?? 0) << 8) |
            (octets[3] ?? 0)) >>>
        0
    )
}

function ipv4RangeFromCidr(
    cidr: string
): { readonly start: number; readonly end: number } | null {
    const [address, prefixRaw] = cidr.split('/')
    if (address === undefined || prefixRaw === undefined) return null
    const octets = parseIpv4(address)
    if (octets === null) return null
    if (!/^\d{1,2}$/.test(prefixRaw)) return null
    const prefix = Number(prefixRaw)
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
    const start = (ipv4ToInt(octets) & mask) >>> 0
    const end = (start | (~mask >>> 0)) >>> 0
    return { start, end }
}

function isIpv6(value: string): boolean {
    return value.includes(':') && /^[0-9a-fA-F:]+$/.test(value)
}

function isMetadataIp(value: string): boolean {
    const normalized = value.replace(/^\[|\]$/g, '').toLowerCase()
    const octets = parseIpv4(normalized)
    if (octets !== null) {
        return octets[0] === 169 && octets[1] === 254
    }
    return (
        normalized === 'fd00:ec2::254' ||
        normalized.startsWith('fe80:') ||
        normalized === 'fe80::'
    )
}

function isLoopbackIp(value: string): boolean {
    const normalized = value.replace(/^\[|\]$/g, '').toLowerCase()
    if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') return true
    const octets = parseIpv4(normalized)
    if (octets === null) return false
    return octets[0] === 127 || octets.every((octet) => octet === 0)
}

function isPrivateIp(value: string): boolean {
    const normalized = value.replace(/^\[|\]$/g, '').toLowerCase()
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true
    if (normalized.startsWith('fe80:')) return true
    const octets = parseIpv4(normalized)
    if (octets === null) return false
    const [a = 0, b = 0] = octets
    return (
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        a === 127 ||
        a === 0
    )
}

function isMetadataCidr(cidr: string): boolean {
    const range = ipv4RangeFromCidr(cidr)
    if (range === null) {
        const [address] = cidr.split('/')
        return address !== undefined && isMetadataIp(address)
    }
    const metadataStart = ipv4ToInt([169, 254, 0, 0])
    const metadataEnd = ipv4ToInt([169, 254, 255, 255])
    return range.start <= metadataEnd && range.end >= metadataStart
}

function isPrivateCidr(cidr: string): boolean {
    const range = ipv4RangeFromCidr(cidr)
    if (range === null) {
        const [address] = cidr.split('/')
        if (address === undefined) return false
        return isPrivateIp(address) || isLoopbackIp(address)
    }
    const privateRanges = [
        [10, 0, 0, 0, 8],
        [172, 16, 0, 0, 12],
        [192, 168, 0, 0, 16],
        [100, 64, 0, 0, 10],
        [127, 0, 0, 0, 8],
        [169, 254, 0, 0, 16],
        [0, 0, 0, 0, 8],
    ] as const
    for (const [a, b, c, d, prefix] of privateRanges) {
        const baseRange = ipv4RangeFromCidr(
            `${String(a)}.${String(b)}.${String(c)}.${String(d)}/${String(prefix)}`
        )
        if (
            baseRange !== null &&
            range.start <= baseRange.end &&
            range.end >= baseRange.start
        ) {
            return true
        }
    }
    return false
}

function isLoopbackCidr(cidr: string): boolean {
    const range = ipv4RangeFromCidr(cidr)
    if (range === null) {
        const [address] = cidr.split('/')
        return address !== undefined && isLoopbackIp(address)
    }
    const loopback = ipv4RangeFromCidr('127.0.0.0/8')
    return (
        loopback !== null &&
        range.start <= loopback.end &&
        range.end >= loopback.start
    )
}

function isControlPlaneHost(host: string): boolean {
    if (CONTROL_HOSTNAMES.has(host)) return true
    if (host.endsWith('.internal') || host.endsWith('.local')) return true
    if (host.endsWith('.svc') || host.endsWith('.svc.cluster.local'))
        return true
    if (host.startsWith('deployer-')) return true
    return false
}

function normalizeHost(raw: string, field: string): string {
    const host = raw.trim().toLowerCase()
    if (host.length === 0 || host.length > 253) {
        throw egressInvalid(field, 'Egress host must be 1-253 characters')
    }
    if (
        host.includes('*') ||
        host.includes('/') ||
        host.includes('@') ||
        host.includes(' ') ||
        host.includes('\t') ||
        host.includes('\n') ||
        host.includes('\r')
    ) {
        throw egressInvalid(
            field,
            `Egress host "${raw.slice(0, 80)}" contains a forbidden wildcard, scheme or path`
        )
    }
    const unbracketed =
        host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
    if (
        parseIpv4(unbracketed) === null &&
        !isIpv6(unbracketed) &&
        !HOSTNAME_PATTERN.test(unbracketed)
    ) {
        throw egressInvalid(
            field,
            `Egress host "${raw.slice(0, 80)}" is not a valid hostname or IP`
        )
    }
    return host
}

function normalizeCidr(raw: string, field: string): string {
    const cidr = raw.trim().toLowerCase()
    const slash = cidr.indexOf('/')
    if (slash <= 0 || cidr.includes('/', slash + 1)) {
        throw egressInvalid(
            field,
            'Egress CIDR must be written as address/prefix'
        )
    }
    const address = cidr.slice(0, slash)
    const prefixText = cidr.slice(slash + 1)
    if (
        address.includes('*') ||
        address.includes(' ') ||
        !/^\d{1,3}$/.test(prefixText)
    ) {
        throw egressInvalid(
            field,
            'Egress CIDR is malformed or contains a wildcard'
        )
    }
    const prefix = Number(prefixText)
    if (parseIpv4(address) !== null) {
        if (prefix < 1 || prefix > 32) {
            throw egressInvalid(
                field,
                'Egress IPv4 CIDR prefix must be between 1 and 32; wildcard 0.0.0.0/0 is refused'
            )
        }
        return cidr
    }
    if (!isIpv6(address)) {
        throw egressInvalid(field, 'Egress CIDR address must be IPv4 or IPv6')
    }
    if (prefix < 1 || prefix > 128) {
        throw egressInvalid(
            field,
            'Egress IPv6 CIDR prefix must be between 1 and 128; wildcard ::/0 is refused'
        )
    }
    if (address === '::' && prefix === 0) {
        throw egressInvalid(field, 'Egress wildcard CIDR is refused')
    }
    return cidr
}

function normalizePorts(
    entry: BuildEgressAllowEntry,
    field: string
): readonly number[] {
    const rawPorts: number[] = []
    if (entry.port !== undefined) {
        if (!Number.isInteger(entry.port)) {
            throw egressInvalid(field, 'Egress port must be an integer')
        }
        rawPorts.push(entry.port)
    }
    if (entry.ports !== undefined) {
        if (!Array.isArray(entry.ports)) {
            throw egressInvalid(field, 'Egress ports must be an array')
        }
        for (const port of entry.ports) {
            if (typeof port !== 'number' || !Number.isInteger(port)) {
                throw egressInvalid(field, 'Egress ports must be integers')
            }
            rawPorts.push(port)
        }
    }
    if (rawPorts.length === 0) return [443]
    if (rawPorts.length > MAX_BUILD_EGRESS_PORTS) {
        throw egressInvalid(
            field,
            `Egress entry may name at most ${String(MAX_BUILD_EGRESS_PORTS)} ports`
        )
    }
    for (const port of rawPorts) {
        if (port < 1 || port > 65_535) {
            throw egressInvalid(
                field,
                'Egress ports must be between 1 and 65535'
            )
        }
    }
    return [...new Set(rawPorts)].sort((a, b) => a - b)
}

/**
 * Validate and normalize a build egress allowlist. Wildcards, metadata
 * endpoints and (unless explicitly requested) loopback, private and
 * control-plane destinations are refused with a typed error.
 */
export function validateBuildEgressPolicy(
    policy: BuildEgressPolicyInput
): NormalizedBuildEgressPolicy {
    if (!isRecord(policy)) {
        throw egressInvalid('policy', 'Egress policy must be an object')
    }
    const mode: unknown = policy.mode
    if (mode !== undefined && mode !== 'allowlist') {
        throw egressInvalid(
            'mode',
            'Build egress policy mode must be allowlist'
        )
    }
    const rawAllowlist: unknown = policy.allowlist
    if (!Array.isArray(rawAllowlist)) {
        throw egressInvalid(
            'allowlist',
            'Build egress policy must declare an allowlist array'
        )
    }
    const allowlist: readonly unknown[] = rawAllowlist
    if (allowlist.length > MAX_BUILD_EGRESS_ENTRIES) {
        throw egressInvalid(
            'allowlist',
            `Build egress allowlist may contain at most ${String(MAX_BUILD_EGRESS_ENTRIES)} entries`
        )
    }
    const allowPrivateRanges = policy.allowPrivateRanges === true
    const allowLoopback = policy.allowLoopback === true
    const allowControlPlane = policy.allowControlPlane === true
    const rules: NormalizedBuildEgressRule[] = []
    for (let index = 0; index < allowlist.length; index += 1) {
        const raw = allowlist[index]
        const field = `allowlist[${String(index)}]`
        const entry = (
            typeof raw === 'string' ? { host: raw } : raw
        ) as BuildEgressAllowEntry
        if (!isRecord(entry)) {
            throw egressInvalid(
                field,
                'Egress allowlist entry must be an object or hostname'
            )
        }
        const hasHost =
            typeof entry.host === 'string' && entry.host.trim() !== ''
        const hasCidr =
            typeof entry.cidr === 'string' && entry.cidr.trim() !== ''
        if (hasHost === hasCidr) {
            throw egressInvalid(
                field,
                'Egress entry must name exactly one of host or cidr'
            )
        }
        if (
            entry.host !== undefined &&
            entry.host !== null &&
            typeof entry.host !== 'string'
        ) {
            throw egressInvalid(field, 'Egress host must be a string')
        }
        if (
            entry.cidr !== undefined &&
            entry.cidr !== null &&
            typeof entry.cidr !== 'string'
        ) {
            throw egressInvalid(field, 'Egress cidr must be a string')
        }
        const protocol: unknown = entry.protocol ?? 'tcp'
        if (protocol !== 'tcp' && protocol !== 'udp') {
            throw egressInvalid(field, 'Egress protocol must be tcp or udp')
        }
        const ports = normalizePorts(entry, field)
        if (hasHost) {
            const host = normalizeHost(entry.host ?? '', `${field}.host`)
            if (host.includes('*')) {
                throw egressInvalid(
                    `${field}.host`,
                    'Wildcard hosts are refused'
                )
            }
            if (
                METADATA_HOSTNAMES.has(host) ||
                isMetadataIp(host) ||
                host === '169.254.169.254'
            ) {
                throw egressInvalid(
                    `${field}.host`,
                    'Cloud metadata endpoints are never allowed in build egress'
                )
            }
            if (
                host === 'localhost' ||
                host.endsWith('.localhost') ||
                isLoopbackIp(host)
            ) {
                if (!allowLoopback) {
                    throw egressInvalid(
                        `${field}.host`,
                        `Loopback destination "${host}" requires explicit allowLoopback`
                    )
                }
            } else if (
                CONTROL_HOSTNAMES.has(host) ||
                host.endsWith('.svc') ||
                host.endsWith('.svc.cluster.local')
            ) {
                if (!allowControlPlane) {
                    throw egressInvalid(
                        `${field}.host`,
                        `Control-plane hostname "${host}" requires explicit allowControlPlane`
                    )
                }
            } else if (
                isPrivateIp(host) ||
                isControlPlaneHost(host) ||
                (!host.includes('.') && !host.includes(':'))
            ) {
                if (!allowPrivateRanges) {
                    throw egressInvalid(
                        `${field}.host`,
                        `Private or internal destination "${host}" requires explicit allowPrivateRanges`
                    )
                }
            }
            rules.push({
                host,
                cidr: null,
                ports,
                protocol,
            })
        } else {
            const cidr = normalizeCidr(entry.cidr ?? '', `${field}.cidr`)
            const address = cidr.slice(0, cidr.indexOf('/'))
            if (isMetadataCidr(cidr)) {
                throw egressInvalid(
                    `${field}.cidr`,
                    'Cloud metadata and link-local ranges are never allowed in build egress'
                )
            }
            if (isLoopbackCidr(cidr)) {
                if (!allowLoopback) {
                    throw egressInvalid(
                        `${field}.cidr`,
                        `Loopback range "${cidr}" requires explicit allowLoopback`
                    )
                }
            } else if (isPrivateCidr(cidr)) {
                if (!allowPrivateRanges) {
                    throw egressInvalid(
                        `${field}.cidr`,
                        `Private range "${cidr}" requires explicit allowPrivateRanges`
                    )
                }
            }
            if (isMetadataIp(address)) {
                throw egressInvalid(
                    `${field}.cidr`,
                    'Cloud metadata endpoints are never allowed in build egress'
                )
            }
            rules.push({
                host: null,
                cidr,
                ports,
                protocol,
            })
        }
    }
    rules.sort((left, right) => {
        const leftKey = `${left.host ?? left.cidr ?? ''}|${left.protocol}|${left.ports.join(',')}`
        const rightKey = `${right.host ?? right.cidr ?? ''}|${right.protocol}|${right.ports.join(',')}`
        return leftKey.localeCompare(rightKey)
    })
    return {
        mode: 'allowlist',
        allowlist: rules,
        allowPrivateRanges,
        allowLoopback,
        allowControlPlane,
    }
}

export function buildEgressPolicyHash(policy: unknown): string {
    return sha256Hex(canonicalJson(policy))
}

function canonicalValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((entry) => canonicalValue(entry))
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(record).sort()) {
            const entry = record[key]
            if (entry !== undefined) sorted[key] = canonicalValue(entry)
        }
        return sorted
    }
    return value
}

export function canonicalJson(value: unknown): string {
    return JSON.stringify(canonicalValue(value))
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

export type BuildAttestationStatementInput = {
    readonly buildAttemptId: string
    readonly jobId: string
    readonly workerNodeId: string
    readonly imageDigest: string
    readonly sourceDigest: string
    readonly builderVersion: string
    readonly startedAt: string
    readonly finishedAt: string
    readonly egressPolicyHash: string
}

export type BuildAttestationStatement = BuildAttestationStatementInput & {
    readonly type: typeof BUILD_ATTESTATION_TYPE
}

export type SignedBuildAttestation = {
    readonly statement: BuildAttestationStatement
    readonly statementHash: string
    readonly signerKeyId: string
    readonly signerPublicKey: string
    readonly signature: string
    readonly signedAt: string
}

export type BuildAttestationSigningOptions = {
    readonly signerKeyId: string
    readonly privateKeyPem: string
    readonly publicKeyPem?: string
    readonly signedAt?: string
}

export type BuildAttestationVerificationInput = {
    readonly statement: unknown
    readonly statementHash: string
    readonly signerKeyId?: string
    readonly signerPublicKey: string
    readonly signature: string
    readonly signedAt?: string | Date
}

export type BuildAttestationExpected = {
    readonly buildAttemptId?: string
    readonly jobId?: string
    readonly workerNodeId?: string
    readonly imageDigest?: string
    readonly sourceDigest?: string
    readonly egressPolicyHash?: string
    readonly signerKeyId?: string
}

const ISO_TIMESTAMP_PATTERN =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
const DIGEST_PATTERN = /^(?:[^\s@]+@)?sha256:[0-9a-f]{64}$/
const HASH_PATTERN = /^[0-9a-f]{64}$/

function boundedString(
    value: unknown,
    field: string,
    max: number,
    code: string
): string {
    if (typeof value !== 'string') {
        throw attestationInvalid(code, `Attestation ${field} must be a string`)
    }
    const trimmed = value.trim()
    if (trimmed.length === 0 || trimmed.length > max) {
        throw attestationInvalid(
            code,
            `Attestation ${field} must be 1-${String(max)} characters`
        )
    }
    return trimmed
}

function timestampValue(value: unknown, field: string, code: string): string {
    const text = boundedString(value, field, 64, code)
    if (!ISO_TIMESTAMP_PATTERN.test(text)) {
        throw attestationInvalid(
            code,
            `Attestation ${field} must be an ISO-8601 timestamp`
        )
    }
    if (Number.isNaN(Date.parse(text))) {
        throw attestationInvalid(
            code,
            `Attestation ${field} is not a valid timestamp`
        )
    }
    return text
}

function normalizeStatement(input: unknown): BuildAttestationStatement {
    const code = 'attestation_statement_invalid'
    if (!isRecord(input)) {
        throw attestationInvalid(
            code,
            'Attestation statement must be an object'
        )
    }
    if (input.type !== undefined && input.type !== BUILD_ATTESTATION_TYPE) {
        throw attestationInvalid(
            code,
            'Attestation statement has an unsupported type'
        )
    }
    const buildAttemptId = boundedString(
        input.buildAttemptId,
        'buildAttemptId',
        256,
        code
    )
    const jobId = boundedString(input.jobId, 'jobId', 256, code)
    const workerNodeId = boundedString(
        input.workerNodeId,
        'workerNodeId',
        128,
        code
    )
    const imageDigest = boundedString(
        input.imageDigest,
        'imageDigest',
        700,
        code
    )
    if (!DIGEST_PATTERN.test(imageDigest)) {
        throw attestationInvalid(
            code,
            'Attestation imageDigest must be digest-pinned (sha256:<64 hex>)'
        )
    }
    const sourceDigest = boundedString(
        input.sourceDigest,
        'sourceDigest',
        256,
        code
    )
    const builderVersion = boundedString(
        input.builderVersion,
        'builderVersion',
        128,
        code
    )
    const startedAt = timestampValue(input.startedAt, 'startedAt', code)
    const finishedAt = timestampValue(input.finishedAt, 'finishedAt', code)
    if (Date.parse(finishedAt) < Date.parse(startedAt)) {
        throw attestationInvalid(
            code,
            'Attestation finishedAt must not be earlier than startedAt'
        )
    }
    const egressPolicyHash = boundedString(
        input.egressPolicyHash,
        'egressPolicyHash',
        64,
        code
    )
    if (!HASH_PATTERN.test(egressPolicyHash)) {
        throw attestationInvalid(
            code,
            'Attestation egressPolicyHash must be a 64-character lowercase hex SHA-256'
        )
    }
    return {
        type: BUILD_ATTESTATION_TYPE,
        buildAttemptId,
        jobId,
        workerNodeId,
        imageDigest,
        sourceDigest,
        builderVersion,
        startedAt,
        finishedAt,
        egressPolicyHash,
    }
}

export function buildAttestationStatement(
    input: BuildAttestationStatementInput
): BuildAttestationStatement {
    return normalizeStatement(input)
}

export function buildAttestationStatementHash(
    statement: BuildAttestationStatement
): string {
    return sha256Hex(canonicalJson(normalizeStatement(statement)))
}

export function signBuildAttestation(
    input: BuildAttestationStatement,
    options: BuildAttestationSigningOptions
): SignedBuildAttestation {
    const statement = normalizeStatement(input)
    const signerKeyId = boundedString(
        options.signerKeyId,
        'signerKeyId',
        256,
        'attestation_signing_invalid'
    )
    if (
        typeof options.privateKeyPem !== 'string' ||
        options.privateKeyPem.trim() === ''
    ) {
        throw attestationInvalid(
            'attestation_signing_invalid',
            'Attestation signer private key is missing'
        )
    }
    let signedAt: string
    try {
        signedAt =
            options.signedAt === undefined
                ? new Date().toISOString()
                : timestampValue(
                      options.signedAt,
                      'signedAt',
                      'attestation_signing_invalid'
                  )
    } catch (cause) {
        if (cause instanceof BuildAttestationInvalid) throw cause
        throw attestationInvalid(
            'attestation_signing_invalid',
            `Attestation signedAt is invalid: ${reasonOf(cause)}`
        )
    }
    try {
        const privateKey = createPrivateKey(options.privateKeyPem)
        const publicKeyPem =
            options.publicKeyPem ??
            createPublicKey(privateKey)
                .export({ type: 'spki', format: 'pem' })
        const payload = Buffer.from(canonicalJson(statement), 'utf8')
        const signature = sign(null, payload, privateKey).toString('base64')
        return {
            statement,
            statementHash: buildAttestationStatementHash(statement),
            signerKeyId,
            signerPublicKey: publicKeyPem,
            signature,
            signedAt,
        }
    } catch (cause) {
        if (cause instanceof BuildAttestationInvalid) throw cause
        throw attestationInvalid(
            'attestation_signing_failed',
            `Ed25519 attestation signing failed: ${reasonOf(cause)}`
        )
    }
}

export function verifyBuildAttestation(
    input: BuildAttestationVerificationInput,
    expected: BuildAttestationExpected = {}
): BuildAttestationStatement {
    if (!isRecord(input)) {
        throw attestationInvalid(
            'attestation_invalid',
            'Build attestation must be an object'
        )
    }
    const statement = normalizeStatement(input.statement)
    const statementHash = boundedString(
        input.statementHash,
        'statementHash',
        64,
        'attestation_hash_invalid'
    )
    if (!HASH_PATTERN.test(statementHash)) {
        throw attestationInvalid(
            'attestation_hash_invalid',
            'Attestation statementHash must be 64 lowercase hex characters'
        )
    }
    const computedHash = buildAttestationStatementHash(statement)
    if (statementHash !== computedHash) {
        throw attestationInvalid(
            'attestation_hash_mismatch',
            'Attestation statementHash does not match the canonical statement'
        )
    }
    const signerPublicKey = boundedString(
        input.signerPublicKey,
        'signerPublicKey',
        4096,
        'attestation_signature_invalid'
    )
    const signature = boundedString(
        input.signature,
        'signature',
        2048,
        'attestation_signature_invalid'
    )
    if (input.signerKeyId !== undefined) {
        boundedString(
            input.signerKeyId,
            'signerKeyId',
            256,
            'attestation_signature_invalid'
        )
        if (
            expected.signerKeyId !== undefined &&
            input.signerKeyId !== expected.signerKeyId
        ) {
            throw attestationInvalid(
                'attestation_signer_mismatch',
                `Attestation signer key "${input.signerKeyId}" is not the expected signer`
            )
        }
    } else if (expected.signerKeyId !== undefined) {
        throw attestationInvalid(
            'attestation_signer_missing',
            'Attestation signerKeyId is required'
        )
    }
    if (input.signedAt !== undefined) {
        const signedAt =
            input.signedAt instanceof Date
                ? input.signedAt.toISOString()
                : timestampValue(
                      input.signedAt,
                      'signedAt',
                      'attestation_signature_invalid'
                  )
        if (signedAt.length === 0) {
            throw attestationInvalid(
                'attestation_signature_invalid',
                'Attestation signedAt is required'
            )
        }
    }
    try {
        const publicKey = createPublicKey(signerPublicKey)
        const signatureBytes = Buffer.from(signature, 'base64')
        if (signatureBytes.length === 0) {
            throw new Error('signature is empty')
        }
        const valid = verify(
            null,
            Buffer.from(canonicalJson(statement), 'utf8'),
            publicKey,
            signatureBytes
        )
        if (!valid) {
            throw attestationInvalid(
                'attestation_signature_invalid',
                'Ed25519 attestation signature is invalid'
            )
        }
    } catch (cause) {
        if (cause instanceof BuildAttestationInvalid) throw cause
        throw attestationInvalid(
            'attestation_signature_invalid',
            `Attestation signature could not be verified: ${reasonOf(cause)}`
        )
    }
    const bindingChecks: readonly (readonly [
        keyof BuildAttestationExpected,
        keyof BuildAttestationStatementInput,
    ])[] = [
        ['buildAttemptId', 'buildAttemptId'],
        ['jobId', 'jobId'],
        ['workerNodeId', 'workerNodeId'],
        ['imageDigest', 'imageDigest'],
        ['sourceDigest', 'sourceDigest'],
        ['egressPolicyHash', 'egressPolicyHash'],
    ]
    for (const [expectedKey, statementKey] of bindingChecks) {
        const expectedValue = expected[expectedKey]
        if (
            expectedValue !== undefined &&
            expectedValue !== statement[statementKey]
        ) {
            throw attestationInvalid(
                'attestation_binding_mismatch',
                `Attestation ${statementKey} does not match the job`
            )
        }
    }
    return statement
}

export type BuilderWorkerCandidate = {
    readonly id: string
    readonly organizationId: string
    readonly nodeId: string
    readonly memberKind?: string
    readonly capabilities: readonly string[] | null | undefined
    readonly status: string
    readonly rootless?: boolean
    readonly maxJobs: number
    readonly activeJobs: number
    readonly labels?: Readonly<Record<string, string>> | null
    readonly lastHeartbeatAt?: Date | string | null
}

export type SelectBuilderWorkerRequirements = {
    readonly organizationId: string
    readonly requiredCapabilities?: readonly string[]
    readonly labels?: Readonly<Record<string, string>>
    readonly region?: string | null
    readonly excludeWorkerIds?: readonly string[]
    readonly now?: Date
    readonly heartbeatTimeoutMs?: number
}

function missingCapabilitiesOf(
    worker: BuilderWorkerCandidate,
    required: readonly string[]
): readonly string[] {
    const workerCaps = new Set(
        (worker.capabilities ?? [])
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim().toLowerCase())
    )
    return required.filter((capability) => !workerCaps.has(capability))
}

function workerLabelsMatch(
    worker: BuilderWorkerCandidate,
    requirements: SelectBuilderWorkerRequirements
): boolean {
    const labels = worker.labels ?? {}
    for (const [key, value] of Object.entries(requirements.labels ?? {})) {
        if (labels[key] !== value) return false
    }
    if (requirements.region !== undefined && requirements.region !== null) {
        const region = labels['deployer.region'] ?? labels.region
        if (region !== requirements.region) return false
    }
    return true
}

function workerHeartbeatFresh(
    worker: BuilderWorkerCandidate,
    requirements: SelectBuilderWorkerRequirements
): boolean {
    if (
        requirements.now === undefined ||
        worker.lastHeartbeatAt === undefined ||
        worker.lastHeartbeatAt === null
    ) {
        return true
    }
    const timestamp =
        worker.lastHeartbeatAt instanceof Date
            ? worker.lastHeartbeatAt.getTime()
            : Date.parse(worker.lastHeartbeatAt)
    if (Number.isNaN(timestamp)) return false
    const timeout =
        requirements.heartbeatTimeoutMs ?? DEFAULT_BUILD_HEARTBEAT_TIMEOUT_MS
    return requirements.now.getTime() - timestamp <= timeout
}

function basicWorkerEligible(
    worker: BuilderWorkerCandidate,
    requirements: SelectBuilderWorkerRequirements
): boolean {
    return (
        worker.organizationId === requirements.organizationId &&
        (worker.memberKind === undefined ||
            worker.memberKind === BUILDER_MEMBER_KIND) &&
        worker.status === 'online' &&
        worker.rootless !== false &&
        worker.maxJobs >= 1 &&
        worker.activeJobs >= 0 &&
        !(requirements.excludeWorkerIds ?? []).includes(worker.id) &&
        workerHeartbeatFresh(worker, requirements)
    )
}

/**
 * Deterministic builder selection: online rootless builders in the same tenant
 * with every required capability, matching labels/region and spare capacity.
 * Least busy wins, then the most spare capacity, then node id and worker id.
 */
export function selectBuilderWorker(
    candidates: readonly BuilderWorkerCandidate[],
    requirements: SelectBuilderWorkerRequirements
): BuilderWorkerCandidate {
    const required = normalizeBuilderCapabilities(
        [...(requirements.requiredCapabilities ?? [])].sort()
    )
    const inTenant = candidates.filter(
        (candidate) =>
            candidate.organizationId === requirements.organizationId &&
            (candidate.memberKind === undefined ||
                candidate.memberKind === BUILDER_MEMBER_KIND)
    )
    const eligible: BuilderWorkerCandidate[] = []
    const missingCapabilitySets: {
        readonly worker: BuilderWorkerCandidate
        readonly missing: readonly string[]
    }[] = []
    let fullWorkers = 0
    let labelMismatches = 0
    for (const candidate of inTenant) {
        if (!basicWorkerEligible(candidate, requirements)) continue
        if (!workerLabelsMatch(candidate, requirements)) {
            labelMismatches += 1
            continue
        }
        const missing = missingCapabilitiesOf(candidate, required)
        if (missing.length > 0) {
            missingCapabilitySets.push({ worker: candidate, missing })
            continue
        }
        if (candidate.activeJobs >= candidate.maxJobs) {
            fullWorkers += 1
            continue
        }
        eligible.push(candidate)
    }
    eligible.sort(
        (left, right) =>
            left.activeJobs - right.activeJobs ||
            right.maxJobs -
                right.activeJobs -
                (left.maxJobs - left.activeJobs) ||
            left.nodeId.localeCompare(right.nodeId) ||
            left.id.localeCompare(right.id)
    )
    const selected = eligible[0]
    if (selected === undefined) {
        if (missingCapabilitySets.length > 0 && fullWorkers === 0) {
            const best = [...missingCapabilitySets].sort(
                (left, right) =>
                    left.missing.length - right.missing.length ||
                    left.worker.nodeId.localeCompare(right.worker.nodeId) ||
                    left.worker.id.localeCompare(right.worker.id)
            )[0]
            const missing = best?.missing ?? required
            throw new BuildWorkerCapabilityMissing({
                reason: `No online builder in organization "${requirements.organizationId}" carries every required capability`,
                dependency: BUILD_SANDBOX_DEPENDENCY,
                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                requiredCapabilities: required,
                missingCapabilities: missing,
                workerId: best?.worker.id ?? null,
            })
        }
        if (fullWorkers > 0) {
            throw new BuildWorkerUnavailable({
                reason: `All eligible builders in organization "${requirements.organizationId}" are at capacity (${String(fullWorkers)} full)`,
                code: 'capacity_exhausted',
                dependency: BUILD_SANDBOX_DEPENDENCY,
                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                workerId: null,
            })
        }
        if (labelMismatches > 0) {
            throw new BuildWorkerUnavailable({
                reason: `No online builder in organization "${requirements.organizationId}" matches the required labels or region`,
                code: 'label_mismatch',
                dependency: BUILD_SANDBOX_DEPENDENCY,
                manualPath: BUILD_SANDBOX_MANUAL_PATH,
                workerId: null,
            })
        }
        throw new BuildWorkerUnavailable({
            reason: `No online rootless builder is registered in organization "${requirements.organizationId}"`,
            code: 'no_online_builder',
            dependency: BUILD_SANDBOX_DEPENDENCY,
            manualPath: BUILD_SANDBOX_MANUAL_PATH,
            workerId: null,
        })
    }
    return selected
}

export type BuildSandboxJobPlanInput = {
    readonly id: string
    readonly organizationId: string
    readonly status: string
    readonly attempts: number
    readonly priority?: number
    readonly workerId?: string | null
}

export type BuilderWorkerPlanInput = {
    readonly id: string
    readonly organizationId: string
    readonly nodeId: string
    readonly status: string
    readonly rootless?: boolean
    readonly maxJobs?: number
    readonly activeJobs?: number
}

export type BuildJobDispatchOptions = {
    readonly now?: Date
    readonly leaseMs?: number
    readonly leaseOwner?: string
    readonly maxAttempts?: number
}

export type BuildJobDispatchPlan = {
    readonly jobId: string
    readonly workerId: string
    readonly workerNodeId: string
    readonly organizationId: string
    readonly leaseOwner: string
    readonly attempt: number
    readonly status: 'dispatched'
    readonly priority: number
    readonly leaseExpiresAt: string
}

function dispatchRefused(
    code: string,
    reason: string,
    jobId: string | null,
    workerId: string | null
): BuildSandboxDispatchRefused {
    return new BuildSandboxDispatchRefused({
        code,
        reason,
        dependency: BUILD_SANDBOX_DEPENDENCY,
        manualPath: BUILD_SANDBOX_MANUAL_PATH,
        jobId,
        workerId,
    })
}

/**
 * Plan a bounded, leased dispatch for one queued job to one builder worker.
 * Refuses terminal jobs, draining/revoked/offline workers, mismatched tenants
 * and exhausted attempts instead of silently retrying forever.
 */
export function planBuildJobDispatch(
    job: BuildSandboxJobPlanInput,
    worker: BuilderWorkerPlanInput,
    options: BuildJobDispatchOptions = {}
): BuildJobDispatchPlan {
    if (job.organizationId !== worker.organizationId) {
        throw dispatchRefused(
            'organization_mismatch',
            'Build job and builder worker belong to different organizations',
            job.id,
            worker.id
        )
    }
    if (TERMINAL_JOB_STATUSES.has(job.status)) {
        throw dispatchRefused(
            'job_terminal',
            `Build job is already terminal (${job.status})`,
            job.id,
            worker.id
        )
    }
    if (worker.status === 'draining') {
        throw dispatchRefused(
            'worker_draining',
            `Builder worker "${worker.id}" is draining and accepts no new build jobs`,
            job.id,
            worker.id
        )
    }
    if (worker.status === 'revoked') {
        throw dispatchRefused(
            'worker_revoked',
            `Builder worker "${worker.id}" is revoked`,
            job.id,
            worker.id
        )
    }
    if (worker.status !== 'online') {
        throw dispatchRefused(
            'worker_offline',
            `Builder worker "${worker.id}" is ${worker.status}`,
            job.id,
            worker.id
        )
    }
    if (worker.rootless === false) {
        throw dispatchRefused(
            'worker_not_rootless',
            `Builder worker "${worker.id}" is not rootless`,
            job.id,
            worker.id
        )
    }
    if (
        worker.maxJobs !== undefined &&
        worker.activeJobs !== undefined &&
        worker.activeJobs >= worker.maxJobs
    ) {
        throw dispatchRefused(
            'worker_capacity',
            `Builder worker "${worker.id}" is at capacity`,
            job.id,
            worker.id
        )
    }
    const maxAttempts = options.maxAttempts ?? MAX_BUILD_JOB_ATTEMPTS
    if (
        !Number.isInteger(maxAttempts) ||
        maxAttempts < 1 ||
        maxAttempts > 100
    ) {
        throw dispatchRefused(
            'max_attempts_invalid',
            'Build job maxAttempts must be between 1 and 100',
            job.id,
            worker.id
        )
    }
    if (!Number.isInteger(job.attempts) || job.attempts < 0) {
        throw dispatchRefused(
            'attempts_invalid',
            'Build job attempts must be a non-negative integer',
            job.id,
            worker.id
        )
    }
    if (job.attempts >= maxAttempts) {
        throw dispatchRefused(
            'attempts_exhausted',
            `Build job exhausted its bounded ${String(maxAttempts)} dispatch attempts`,
            job.id,
            worker.id
        )
    }
    const now = options.now ?? new Date()
    if (Number.isNaN(now.getTime())) {
        throw dispatchRefused(
            'clock_invalid',
            'Build dispatch clock is invalid',
            job.id,
            worker.id
        )
    }
    const leaseMs = options.leaseMs ?? DEFAULT_BUILD_LEASE_MS
    if (
        !Number.isInteger(leaseMs) ||
        leaseMs < MIN_BUILD_LEASE_MS ||
        leaseMs > MAX_BUILD_LEASE_MS
    ) {
        throw dispatchRefused(
            'lease_invalid',
            `Build job lease must be between ${String(MIN_BUILD_LEASE_MS)} and ${String(MAX_BUILD_LEASE_MS)} ms`,
            job.id,
            worker.id
        )
    }
    const leaseOwner =
        options.leaseOwner === undefined
            ? `worker:${worker.id}`
            : options.leaseOwner.trim()
    if (leaseOwner.length === 0 || leaseOwner.length > 256) {
        throw dispatchRefused(
            'lease_owner_invalid',
            'Build job lease owner must be 1-256 characters',
            job.id,
            worker.id
        )
    }
    const priority = job.priority ?? 0
    if (!Number.isInteger(priority) || priority < -1000 || priority > 1000) {
        throw dispatchRefused(
            'priority_invalid',
            'Build job priority must be between -1000 and 1000',
            job.id,
            worker.id
        )
    }
    return {
        jobId: job.id,
        workerId: worker.id,
        workerNodeId: worker.nodeId,
        organizationId: job.organizationId,
        leaseOwner,
        attempt: job.attempts + 1,
        status: 'dispatched',
        priority,
        leaseExpiresAt: new Date(now.getTime() + leaseMs).toISOString(),
    }
}

export type BuildJobLeaseView = {
    readonly id: string
    readonly status: string
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | string | null
    readonly attempts: number
}

/** Verify the caller still owns an active lease on a non-terminal job. */
export function assertJobLeaseHeld(
    job: BuildJobLeaseView,
    leaseOwner: string,
    now: Date
): void {
    if (TERMINAL_JOB_STATUSES.has(job.status)) {
        throw new BuildJobLeaseLost({
            reason: `Build job "${job.id}" is already terminal (${job.status})`,
            jobId: job.id,
            leaseOwner,
        })
    }
    if (job.leaseOwner === null || job.leaseOwner !== leaseOwner) {
        throw new BuildJobLeaseLost({
            reason: `Build job "${job.id}" is leased to another owner`,
            jobId: job.id,
            leaseOwner,
        })
    }
    if (job.leaseExpiresAt === null) {
        throw new BuildJobLeaseLost({
            reason: `Build job "${job.id}" has no active lease expiry`,
            jobId: job.id,
            leaseOwner,
        })
    }
    const expiry =
        job.leaseExpiresAt instanceof Date
            ? job.leaseExpiresAt.getTime()
            : Date.parse(job.leaseExpiresAt)
    if (Number.isNaN(expiry) || expiry <= now.getTime()) {
        throw new BuildJobLeaseLost({
            reason: `Build job "${job.id}" lease has expired`,
            jobId: job.id,
            leaseOwner,
        })
    }
}

export function isTerminalBuildJobStatus(status: string): boolean {
    return TERMINAL_JOB_STATUSES.has(status)
}
