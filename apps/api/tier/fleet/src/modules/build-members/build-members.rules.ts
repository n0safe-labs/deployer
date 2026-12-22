import {
    BUILDER_CAPABILITY_CATALOG,
    BUILDER_MEMBER_KIND,
    builderMemberCapabilitiesSchema,
    type BuilderMemberCapability,
} from '@deployer/fleet-contracts/modules/build-members/schemas'

import {
    BUILDER_ENROLLMENT_DEPENDENCY,
    BUILDER_ENROLLMENT_MANUAL_PATH,
    BuilderCapabilityInvalid,
    BuilderEnrollmentIsolationViolation,
} from './build-members.errors'

export { BUILDER_CAPABILITY_CATALOG, BUILDER_MEMBER_KIND }

export const BUILDER_POOL_CONTROL_ROLES = [
    'admin',
    'control',
    'control-plane',
    'control_plane',
    'coordinator',
    'leader',
    'manager',
    'platform',
    'runtime-admin',
    'swarm-manager',
] as const

const CONTROL_SOCKET_PATTERN =
    /\/var\/run\/docker\.sock|docker\.sock|\/run\/deployer-node|\/run\/deployer\/|\/var\/run\/deployer\//i
const DATABASE_URL_PATTERN =
    /^(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis):\/\//i
const CONTROL_HANDOFF_KEY =
    /^(?:platformSecret\w*|swarm(?:Join)?Grant\w*|swarmCredential\w*|joinToken|meshJoinToken|databaseUrl|dbUrl|platformDatabaseUrl|dockerSocket|dockerHost|controlCredentials?|credentials?|secrets?|tokens?|workerToken|nodeDoorCredential|runtimeAdminToken|grants?|env|environment)$/i

const CONTROL_ROLE_SET = new Set<string>(BUILDER_POOL_CONTROL_ROLES)

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isolationViolation(
    field: string,
    reason: string
): BuilderEnrollmentIsolationViolation {
    return new BuilderEnrollmentIsolationViolation({
        reason,
        field,
        dependency: BUILDER_ENROLLMENT_DEPENDENCY,
        manualPath: BUILDER_ENROLLMENT_MANUAL_PATH,
    })
}

export function isBuilderMemberKind(value: unknown): boolean {
    return value === BUILDER_MEMBER_KIND
}

/** Validate a builder capability list against the shared contract catalogue. */
export function validateBuilderMemberCapabilities(
    input: unknown
): readonly BuilderMemberCapability[] {
    const parsed = builderMemberCapabilitiesSchema.safeParse(input)
    if (!parsed.success) {
        const issue = parsed.error.issues[0]
        const path = issue?.path.map(String).join('.') ?? 'capabilities'
        throw new BuilderCapabilityInvalid({
            field: path === '' ? 'capabilities' : path,
            reason: `Builder capabilities are invalid: ${issue?.message ?? 'not a builder capability list'}`,
        })
    }
    return parsed.data
}

export type BuilderEnrollmentIsolationInput = {
    readonly memberKind?: unknown
    readonly nodeId?: unknown
    readonly rootless?: unknown
    readonly privileged?: unknown
    readonly runsAsRoot?: unknown
    readonly user?: unknown
    readonly uid?: unknown
    readonly endpoint?: unknown
    readonly labels?: unknown
    readonly platformSecret?: unknown
    readonly platformSecretRing?: unknown
    readonly swarmGrant?: unknown
    readonly joinToken?: unknown
    readonly databaseUrl?: unknown
    readonly dockerSocket?: unknown
    readonly controlCredentials?: unknown
    readonly credentials?: unknown
    readonly token?: unknown
    readonly env?: unknown
    readonly environment?: unknown
    readonly grants?: unknown
    readonly [key: string]: unknown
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

function scanHandoffMaterial(
    value: unknown,
    path: string,
    depth: number
): void {
    if (depth > 8) return
    if (typeof value === 'string') {
        if (CONTROL_SOCKET_PATTERN.test(value)) {
            throw isolationViolation(
                path,
                `Builder enrollment refuses a control socket path at ${path}`
            )
        }
        if (DATABASE_URL_PATTERN.test(value.trim())) {
            throw isolationViolation(
                path,
                `Builder enrollment refuses a database URL at ${path}; builders never receive control-plane database credentials`
            )
        }
        return
    }
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            const entry: unknown = value[index]
            if (
                typeof entry === 'string' &&
                (path.endsWith('env') || path.endsWith('environment'))
            ) {
                const separator = entry.indexOf('=')
                if (separator > 0) {
                    const key = entry.slice(0, separator).trim()
                    if (CONTROL_HANDOFF_KEY.test(key)) {
                        throw isolationViolation(
                            `${path}[${String(index)}]`,
                            `Builder enrollment refuses control handoff variable "${key.slice(0, 80)}"`
                        )
                    }
                }
            }
            scanHandoffMaterial(entry, `${path}[${String(index)}]`, depth + 1)
        }
        return
    }
    if (!isRecord(value)) return
    for (const [key, entry] of Object.entries(value)) {
        const entryPath = path === '' ? key : `${path}.${key}`
        const hasValue =
            entry !== undefined &&
            entry !== null &&
            entry !== false &&
            entry !== '' &&
            !(Array.isArray(entry) && entry.length === 0) &&
            !(isRecord(entry) && Object.keys(entry).length === 0)
        if (
            CONTROL_HANDOFF_KEY.test(key) &&
            hasValue &&
            // Ordinary builder envelope fields named env/labels are scanned by value; env is refused outright.
            key.toLowerCase() !== 'labels'
        ) {
            if (
                key.toLowerCase() === 'env' ||
                key.toLowerCase() === 'environment'
            ) {
                if (Array.isArray(entry) && entry.length === 0) {
                    // empty env allowed
                } else if (isRecord(entry) && Object.keys(entry).length === 0) {
                    // empty env allowed
                } else {
                    throw isolationViolation(
                        entryPath,
                        `Builder enrollment refuses environment handoff field "${key.slice(0, 80)}"`
                    )
                }
            } else {
                throw isolationViolation(
                    entryPath,
                    `Builder enrollment refuses control-plane handoff field "${key.slice(0, 80)}"`
                )
            }
        }
        scanHandoffMaterial(entry, entryPath, depth + 1)
    }
}

/**
 * Unlike node enrollment — which hands the joiner the platform secret ring,
 * Swarm grant, database URL and mesh join token — a builder member enrollment
 * must carry none of them. Refuses control secrets, grants, sockets, DB URLs,
 * tokens and host-root/privileged specs with a typed violation.
 */
export function assertBuilderEnrollmentIsolation(
    input: BuilderEnrollmentIsolationInput
): void {
    if (!isRecord(input)) {
        throw isolationViolation(
            'enrollment',
            'Builder enrollment input must be an object'
        )
    }
    if (
        input.memberKind !== undefined &&
        input.memberKind !== BUILDER_MEMBER_KIND
    ) {
        throw isolationViolation(
            'memberKind',
            `Builder enrollment must use member kind "${BUILDER_MEMBER_KIND}"`
        )
    }
    if (input.privileged === true) {
        throw isolationViolation(
            'privileged',
            'Builder member must not be privileged'
        )
    }
    if (input.rootless === false) {
        throw isolationViolation(
            'rootless',
            'Builder member must run rootless BuildKit'
        )
    }
    if (
        input.runsAsRoot === true ||
        isRootUser(input.user) ||
        isRootUser(input.uid)
    ) {
        throw isolationViolation('user', 'Builder member must not run as root')
    }
    if (input.endpoint !== undefined) {
        if (
            typeof input.endpoint !== 'string' ||
            input.endpoint.trim() === '' ||
            CONTROL_SOCKET_PATTERN.test(input.endpoint)
        ) {
            throw isolationViolation(
                'endpoint',
                'Builder endpoint must not name a Docker or node control socket'
            )
        }
    }
    scanHandoffMaterial(input, '', 0)
}

export type BuilderPoolMember = {
    readonly id: string
    readonly nodeId: string
    readonly organizationId?: string | null
    readonly memberKind?: string
    readonly roles?: readonly string[] | null
    readonly role?: string | null
    readonly controlPlane?: boolean
    readonly capabilities: readonly string[] | null | undefined
    readonly status?: string | null
    readonly rootless?: boolean
    readonly activeJobs?: number | null
    readonly maxJobs?: number | null
    readonly region?: string | null
    readonly labels?: Readonly<Record<string, string>> | null
}

export type BuilderPoolConstraints = {
    readonly organizationId?: string
    readonly requiredCapabilities?: readonly string[]
    readonly region?: string | null
    readonly labels?: Readonly<Record<string, string>>
    readonly excludeMemberIds?: readonly string[]
}

export type BuilderPoolPlacementRefusalCode =
    | 'no_builder_member'
    | 'control_plane_role'
    | 'capability_missing'
    | 'capacity_exhausted'
    | 'label_mismatch'

export type BuilderPoolPlacementPlan = {
    readonly selected: BuilderPoolMember | null
    readonly eligible: readonly BuilderPoolMember[]
    readonly capacity: {
        readonly totalSlots: number
        readonly activeJobs: number
        readonly availableSlots: number
    }
    readonly refusal: {
        readonly code: BuilderPoolPlacementRefusalCode
        readonly reason: string
    } | null
}

function hasControlPlaneRole(member: BuilderPoolMember): boolean {
    if (member.controlPlane === true) return true
    if (
        typeof member.role === 'string' &&
        CONTROL_ROLE_SET.has(member.role.trim().toLowerCase())
    ) {
        return true
    }
    return (member.roles ?? []).some(
        (role) =>
            typeof role === 'string' &&
            CONTROL_ROLE_SET.has(role.trim().toLowerCase())
    )
}

function memberAvailableStatus(status: string | null | undefined): boolean {
    if (status === undefined || status === null || status === '') return true
    return ['online', 'active', 'ready'].includes(status.toLowerCase())
}

function memberCapabilities(member: BuilderPoolMember): Set<string> {
    return new Set(
        (member.capabilities ?? [])
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim().toLowerCase())
    )
}

function memberLabelsMatch(
    member: BuilderPoolMember,
    constraints: BuilderPoolConstraints
): boolean {
    const labels = member.labels ?? {}
    for (const [key, value] of Object.entries(constraints.labels ?? {})) {
        if (labels[key] !== value) return false
    }
    if (constraints.region !== undefined && constraints.region !== null) {
        const region =
            labels['deployer.region'] ?? member.region ?? labels.region
        if (region !== constraints.region) return false
    }
    return true
}

function memberCapacity(member: BuilderPoolMember): {
    readonly activeJobs: number
    readonly maxJobs: number
    readonly availableSlots: number
} | null {
    const activeJobs = member.activeJobs ?? 0
    const maxJobs = member.maxJobs ?? 1
    if (
        !Number.isInteger(activeJobs) ||
        activeJobs < 0 ||
        !Number.isInteger(maxJobs) ||
        maxJobs < 1 ||
        activeJobs > maxJobs
    ) {
        return null
    }
    return {
        activeJobs,
        maxJobs,
        availableSlots: Math.max(0, maxJobs - activeJobs),
    }
}

/**
 * Pure builder pool placement: selects an online rootless builder member with
 * no control-plane role, every required capability, matching labels/region and
 * spare capacity. Deterministic (least loaded, most spare, node id, member id).
 */
export function planBuilderPoolPlacement(
    members: readonly BuilderPoolMember[],
    constraints: BuilderPoolConstraints = {}
): BuilderPoolPlacementPlan {
    const required =
        constraints.requiredCapabilities === undefined ||
        constraints.requiredCapabilities.length === 0
            ? []
            : validateBuilderMemberCapabilities(
                  constraints.requiredCapabilities
              )
    const eligible: BuilderPoolMember[] = []
    let sawBuilder = false
    let sawControlPlane = false
    let sawCapabilityMissing = false
    let sawCapacityFull = false
    let sawLabelMismatch = false
    for (const member of members) {
        if (
            constraints.organizationId !== undefined &&
            member.organizationId !== undefined &&
            member.organizationId !== null &&
            member.organizationId !== constraints.organizationId
        ) {
            continue
        }
        if ((constraints.excludeMemberIds ?? []).includes(member.id)) {
            continue
        }
        if (member.memberKind !== BUILDER_MEMBER_KIND) continue
        sawBuilder = true
        if (hasControlPlaneRole(member)) {
            sawControlPlane = true
            continue
        }
        if (member.rootless === false) continue
        if (!memberAvailableStatus(member.status)) continue
        const capacity = memberCapacity(member)
        if (capacity === null) continue
        if (!memberLabelsMatch(member, constraints)) {
            sawLabelMismatch = true
            continue
        }
        const capabilities = memberCapabilities(member)
        if (required.some((capability) => !capabilities.has(capability))) {
            sawCapabilityMissing = true
            continue
        }
        if (capacity.availableSlots < 1) {
            sawCapacityFull = true
            continue
        }
        eligible.push(member)
    }
    eligible.sort((left, right) => {
        const leftCapacity = memberCapacity(left)
        const rightCapacity = memberCapacity(right)
        return (
            (leftCapacity?.activeJobs ?? 0) -
                (rightCapacity?.activeJobs ?? 0) ||
            (rightCapacity?.availableSlots ?? 0) -
                (leftCapacity?.availableSlots ?? 0) ||
            left.nodeId.localeCompare(right.nodeId) ||
            left.id.localeCompare(right.id)
        )
    })
    const totals = eligible.reduce(
        (summary, member) => {
            const capacity = memberCapacity(member)
            return {
                totalSlots: summary.totalSlots + (capacity?.maxJobs ?? 0),
                activeJobs: summary.activeJobs + (capacity?.activeJobs ?? 0),
                availableSlots:
                    summary.availableSlots + (capacity?.availableSlots ?? 0),
            }
        },
        { totalSlots: 0, activeJobs: 0, availableSlots: 0 }
    )
    if (eligible.length === 0) {
        const refusal = !sawBuilder
            ? {
                  code: 'no_builder_member' as const,
                  reason: 'No builder member is registered',
              }
            : sawControlPlane && !sawCapabilityMissing && !sawCapacityFull
              ? {
                    code: 'control_plane_role' as const,
                    reason: 'Builder candidates carrying a control-plane role are excluded from the builder pool',
                }
              : sawCapabilityMissing
                ? {
                      code: 'capability_missing' as const,
                      reason: `No builder carries every required capability: ${required.join(', ')}`,
                  }
                : sawCapacityFull
                  ? {
                        code: 'capacity_exhausted' as const,
                        reason: 'Every eligible builder is at capacity',
                    }
                  : sawLabelMismatch
                    ? {
                          code: 'label_mismatch' as const,
                          reason: 'No eligible builder matches the required labels or region',
                      }
                    : {
                          code: 'no_builder_member' as const,
                          reason: 'No online rootless builder member is available',
                      }
        return {
            selected: null,
            eligible: [],
            capacity: totals,
            refusal,
        }
    }
    return {
        selected: eligible[0] ?? null,
        eligible,
        capacity: totals,
        refusal: null,
    }
}
