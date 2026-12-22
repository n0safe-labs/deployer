import {
    RUNTIME_PROCESS_HARDENING_MANUAL_PATH,
    type RuntimeProcessPolicy,
} from '@deployer/runtime-app-contracts'

import { RuntimeAppG03PreconditionError } from './runtime-app.g03.errors'
import type { HardenedProcessSpec } from './runtime-app.g04.rules'

export const HARDENING_DEFAULTS = {
    runAsUid: 1000,
    runAsGid: 1000,
    privileged: false,
    capabilitiesDrop: ['ALL'],
    capabilitiesAdd: [],
    readonlyRootfs: true,
    noNewPrivileges: true,
    seccompProfile: 'RuntimeDefault',
} as const

export type ProcessHardeningPolicy = {
    readonly runAsUid: number
    readonly runAsGid: number
    readonly privileged: boolean
    readonly capabilitiesDrop: readonly string[]
    readonly capabilitiesAdd: readonly string[]
    readonly readonlyRootfs: boolean
    readonly noNewPrivileges: boolean
    readonly seccompProfile: string
}

export type HardenedProcessSpecWithSeccomp = HardenedProcessSpec & {
    readonly seccompProfile: 'RuntimeDefault'
}

export const HARDENING_POLICY_DEPENDENCY = 'process-policy'
export const PROCESS_ENGINE_MANUAL_PATH =
    'Operator → Runtime → process engine (configure Docker engine / DOCKER_HOST and retry)'
export const PROCESS_ENGINE_HARDENING_MANUAL_PATH =
    'Operator → Runtime → process engine (engine must honor hardening spec)'

const COSIGN_DETAILS = {
    dependency: 'cosign-enforce',
    manualPath:
        'Operator → Images → policy (cosign enforcement is not wired in this runtime)',
}
const EGRESS_DETAILS = {
    dependency: 'egress-default-deny',
    manualPath:
        'Operator → Network → egress policy (default-deny lane is not wired in this runtime)',
}
const IMAGE_POLICY_DETAILS = {
    dependency: 'image-policy',
    manualPath:
        'Operator → Images → policy (registry allowlist policy is unavailable)',
}

export type ProcessHardeningConfig = {
    readonly cosignEnforceAvailable: boolean
    readonly egressDefaultDenyAvailable: boolean
    readonly imagePolicyAvailable: boolean
}

export function normalizeHardeningPolicy(
    policy?: Partial<ProcessHardeningPolicy> | null
): ProcessHardeningPolicy {
    return {
        runAsUid: policy?.runAsUid ?? HARDENING_DEFAULTS.runAsUid,
        runAsGid: policy?.runAsGid ?? HARDENING_DEFAULTS.runAsGid,
        privileged: policy?.privileged ?? HARDENING_DEFAULTS.privileged,
        capabilitiesDrop: policy?.capabilitiesDrop ?? [
            ...HARDENING_DEFAULTS.capabilitiesDrop,
        ],
        capabilitiesAdd: policy?.capabilitiesAdd ?? [
            ...HARDENING_DEFAULTS.capabilitiesAdd,
        ],
        readonlyRootfs:
            policy?.readonlyRootfs ?? HARDENING_DEFAULTS.readonlyRootfs,
        noNewPrivileges:
            policy?.noNewPrivileges ?? HARDENING_DEFAULTS.noNewPrivileges,
        seccompProfile:
            policy?.seccompProfile ?? HARDENING_DEFAULTS.seccompProfile,
    }
}

function hardeningDetails(field: string): Record<string, unknown> {
    return {
        field,
        dependency: HARDENING_POLICY_DEPENDENCY,
        manualPath: RUNTIME_PROCESS_HARDENING_MANUAL_PATH,
    }
}

function hasAllCapability(capabilitiesDrop: readonly string[]): boolean {
    return capabilitiesDrop.includes('ALL')
}

function checkPolicy(
    policy: ProcessHardeningPolicy
): RuntimeAppG03PreconditionError | null {
    if (policy.runAsUid <= 0 || policy.runAsGid <= 0) {
        const field = policy.runAsUid <= 0 ? 'runAsUid' : 'runAsGid'
        return new RuntimeAppG03PreconditionError(
            'run_as_root_forbidden',
            'Process hardening policy must run as a non-root numeric uid/gid',
            hardeningDetails(field)
        )
    }
    if (policy.privileged) {
        return new RuntimeAppG03PreconditionError(
            'privileged_forbidden',
            'Process hardening policy must not enable privileged mode',
            hardeningDetails('privileged')
        )
    }
    if (policy.capabilitiesAdd.length > 0) {
        return new RuntimeAppG03PreconditionError(
            'capabilities_add_forbidden',
            'Process hardening policy must not add Linux capabilities',
            hardeningDetails('capabilitiesAdd')
        )
    }
    if (!hasAllCapability(policy.capabilitiesDrop)) {
        return new RuntimeAppG03PreconditionError(
            'capabilities_drop_required',
            'Process hardening policy must drop ALL Linux capabilities',
            hardeningDetails('capabilitiesDrop')
        )
    }
    if (!policy.readonlyRootfs) {
        return new RuntimeAppG03PreconditionError(
            'readonly_rootfs_required',
            'Process hardening policy must keep the root filesystem read-only',
            hardeningDetails('readonlyRootfs')
        )
    }
    if (!policy.noNewPrivileges) {
        return new RuntimeAppG03PreconditionError(
            'no_new_privileges_required',
            'Process hardening policy must enable no-new-privileges',
            hardeningDetails('noNewPrivileges')
        )
    }
    if (policy.seccompProfile !== 'RuntimeDefault') {
        return new RuntimeAppG03PreconditionError(
            'seccomp_profile_unsupported',
            'Process hardening policy must use the RuntimeDefault seccomp profile',
            hardeningDetails('seccompProfile')
        )
    }
    return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function checkSpec(
    spec: unknown,
    expectedNetwork?: string
): RuntimeAppG03PreconditionError | null {
    if (!isRecord(spec)) {
        return new RuntimeAppG03PreconditionError(
            'hardening_spec_invalid',
            'Hardened process spec is missing',
            hardeningDetails('spec')
        )
    }
    const hostConfig = spec.HostConfig
    if (!isRecord(hostConfig)) {
        return new RuntimeAppG03PreconditionError(
            'hardening_spec_invalid',
            'Hardened process spec HostConfig is missing',
            hardeningDetails('HostConfig')
        )
    }
    if (spec.seccompProfile !== 'RuntimeDefault') {
        return new RuntimeAppG03PreconditionError(
            'seccomp_profile_unsupported',
            'Hardened process spec must use the RuntimeDefault seccomp profile',
            hardeningDetails('seccompProfile')
        )
    }
    if (hostConfig.Privileged !== false) {
        return new RuntimeAppG03PreconditionError(
            'privileged_forbidden',
            'Hardened process spec must set Privileged=false',
            hardeningDetails('Privileged')
        )
    }
    if (hostConfig.ReadonlyRootfs !== true) {
        return new RuntimeAppG03PreconditionError(
            'readonly_rootfs_required',
            'Hardened process spec must set ReadonlyRootfs=true',
            hardeningDetails('ReadonlyRootfs')
        )
    }
    const capDrop = hostConfig.CapDrop
    if (
        !Array.isArray(capDrop) ||
        !capDrop.every((item): item is string => typeof item === 'string') ||
        !hasAllCapability(capDrop)
    ) {
        return new RuntimeAppG03PreconditionError(
            'capabilities_drop_required',
            'Hardened process spec must drop ALL capabilities',
            hardeningDetails('CapDrop')
        )
    }
    if (
        hostConfig.CapAdd !== undefined &&
        (!Array.isArray(hostConfig.CapAdd) || hostConfig.CapAdd.length > 0)
    ) {
        return new RuntimeAppG03PreconditionError(
            'capabilities_add_forbidden',
            'Hardened process spec must not add capabilities',
            hardeningDetails('CapAdd')
        )
    }
    const securityOpt = hostConfig.SecurityOpt
    const securityOk =
        Array.isArray(securityOpt) &&
        securityOpt.every((item): item is string => typeof item === 'string') &&
        securityOpt.some((item) => /no-new-privileges/i.test(item)) &&
        !securityOpt.some((item) => /unconfined/i.test(item))
    if (!securityOk) {
        return new RuntimeAppG03PreconditionError(
            'no_new_privileges_required',
            'Hardened process spec must set no-new-privileges without unconfined security options',
            hardeningDetails('SecurityOpt')
        )
    }
    const user = spec.User
    const parsedUser =
        typeof user === 'string' ? /^(\d+)(?::(\d+))?$/.exec(user) : null
    if (
        parsedUser === null ||
        Number(parsedUser[1]) <= 0 ||
        (parsedUser[2] !== undefined && Number(parsedUser[2]) <= 0)
    ) {
        return new RuntimeAppG03PreconditionError(
            'run_as_root_forbidden',
            'Hardened process spec User must be a numeric non-root uid[:gid]',
            hardeningDetails('User')
        )
    }
    const networkMode = hostConfig.NetworkMode
    if (
        typeof networkMode !== 'string' ||
        networkMode === '' ||
        networkMode === 'host' ||
        networkMode === 'bridge' ||
        networkMode === 'default' ||
        networkMode === 'none' ||
        (expectedNetwork !== undefined && networkMode !== expectedNetwork)
    ) {
        return new RuntimeAppG03PreconditionError(
            'network_mode_invalid',
            'Hardened process spec must use the workload network',
            hardeningDetails('NetworkMode')
        )
    }
    const binds = hostConfig.Binds
    const mounts = hostConfig.Mounts
    if (
        (Array.isArray(binds) && binds.length > 0) ||
        (Array.isArray(mounts) && mounts.length > 0)
    ) {
        return new RuntimeAppG03PreconditionError(
            'mounts_forbidden',
            'Hardened process spec must not mount host paths',
            hardeningDetails('Binds')
        )
    }
    const portBindings = hostConfig.PortBindings
    const publishAllPorts = hostConfig.PublishAllPorts
    if (
        (isRecord(portBindings) && Object.keys(portBindings).length > 0) ||
        (publishAllPorts !== undefined && publishAllPorts !== false)
    ) {
        return new RuntimeAppG03PreconditionError(
            'ports_forbidden',
            'Hardened process spec must not publish ports',
            hardeningDetails('PortBindings')
        )
    }
    return null
}

export type ProcessHardeningGateInput = {
    readonly config: ProcessHardeningConfig
    readonly policy?: Partial<ProcessHardeningPolicy> | null
    readonly spec?: unknown
    readonly expectedNetwork?: string
}

/**
 * Pure hardening gate: config dependency gates (cosign/egress/image), policy
 * invariants and optional hardened-spec verification. Returns a typed
 * precondition error or null when everything passes.
 */
export function evaluateProcessHardening(
    input: ProcessHardeningGateInput
): RuntimeAppG03PreconditionError | null {
    if (!input.config.cosignEnforceAvailable) {
        return new RuntimeAppG03PreconditionError(
            'cosign_enforce_unavailable',
            'Process creation requires cosign enforcement, which is not available in this runtime',
            COSIGN_DETAILS
        )
    }
    if (!input.config.egressDefaultDenyAvailable) {
        return new RuntimeAppG03PreconditionError(
            'egress_default_deny_unavailable',
            'Process creation requires default-deny egress, which is not available in this runtime',
            EGRESS_DETAILS
        )
    }
    if (!input.config.imagePolicyAvailable) {
        return new RuntimeAppG03PreconditionError(
            'image_policy_unavailable',
            'Process creation requires the image registry policy, which is not available in this runtime',
            IMAGE_POLICY_DETAILS
        )
    }
    const policy = normalizeHardeningPolicy(input.policy)
    const policyGate = checkPolicy(policy)
    if (policyGate !== null) return policyGate
    if (input.spec !== undefined) {
        return checkSpec(input.spec, input.expectedNetwork)
    }
    return null
}

function safePolicy(
    policy?: Partial<ProcessHardeningPolicy> | null
): ProcessHardeningPolicy {
    const normalized = normalizeHardeningPolicy(policy)
    const capabilitiesDrop = normalized.capabilitiesDrop.filter(
        (item): item is string => typeof item === 'string' && item.length > 0
    )
    if (!hasAllCapability(capabilitiesDrop)) capabilitiesDrop.push('ALL')
    return {
        runAsUid:
            Number.isInteger(normalized.runAsUid) && normalized.runAsUid > 0
                ? normalized.runAsUid
                : HARDENING_DEFAULTS.runAsUid,
        runAsGid:
            Number.isInteger(normalized.runAsGid) && normalized.runAsGid > 0
                ? normalized.runAsGid
                : HARDENING_DEFAULTS.runAsGid,
        privileged: false,
        capabilitiesDrop: [...new Set(capabilitiesDrop)],
        capabilitiesAdd: [],
        readonlyRootfs: true,
        noNewPrivileges: true,
        seccompProfile: 'RuntimeDefault',
    }
}

/**
 * Clone a built spec and force the safe hardening values from the policy onto
 * it. The returned spec is what is persisted and sent to the engine.
 */
export function applyProcessHardeningToSpec(
    spec: HardenedProcessSpec,
    policy?: Partial<ProcessHardeningPolicy> | null
): HardenedProcessSpecWithSeccomp {
    const safe = safePolicy(policy)
    const hostConfig = spec.HostConfig
    const securityOpt = (hostConfig.SecurityOpt ?? [])
        .filter((item) => !/unconfined/i.test(item))
        .filter((item) => !/no-new-privileges/i.test(item))
    securityOpt.push('no-new-privileges=true')
    return {
        ...spec,
        User: `${safe.runAsUid}:${safe.runAsGid}`,
        HostConfig: {
            ...hostConfig,
            NetworkMode: hostConfig.NetworkMode,
            CapDrop: [...safe.capabilitiesDrop],
            CapAdd: [],
            SecurityOpt: securityOpt,
            ReadonlyRootfs: true,
            Privileged: false,
            PublishAllPorts: false,
            PortBindings: {},
        },
        seccompProfile: 'RuntimeDefault',
    } as HardenedProcessSpecWithSeccomp
}

export type ProcessInspectHardening = {
    readonly id?: string
    readonly status?: string
    readonly labels?: Record<string, string>
    readonly health?: 'healthy' | 'unhealthy' | 'unknown' | null
    readonly user?: string | null
    readonly privileged?: boolean | null
    readonly readonlyRootfs?: boolean | null
    readonly capDrop?: readonly string[] | null
    readonly capAdd?: readonly string[] | null
    readonly securityOpt?: readonly string[] | null
    readonly seccompProfile?: 'RuntimeDefault' | 'unconfined' | 'unknown'
    readonly networkMode?: string | null
    readonly image?: string | null
}

export type ProcessInspectVerification =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly kind: 'unavailable' | 'mismatch'
          readonly field: string
          readonly message: string
      }

function missingInspectField(inspect: ProcessInspectHardening): string | null {
    if (typeof inspect.user !== 'string' || inspect.user === '') return 'user'
    if (typeof inspect.privileged !== 'boolean') return 'privileged'
    if (typeof inspect.readonlyRootfs !== 'boolean') return 'readonlyRootfs'
    if (!Array.isArray(inspect.capDrop)) return 'capDrop'
    if (!Array.isArray(inspect.capAdd)) return 'capAdd'
    if (!Array.isArray(inspect.securityOpt)) return 'securityOpt'
    if (typeof inspect.networkMode !== 'string' || inspect.networkMode === '') {
        return 'networkMode'
    }
    return null
}

/**
 * Verify the engine actually honored the hardened spec on the created
 * container. Missing fields mean the engine adapter cannot prove hardening.
 */
export function verifyProcessInspectHardening(input: {
    readonly inspect: ProcessInspectHardening
    readonly policy?: Partial<ProcessHardeningPolicy> | null
    readonly expectedNetwork: string
}): ProcessInspectVerification {
    const policy = normalizeHardeningPolicy(input.policy)
    const inspect = input.inspect
    const missing = missingInspectField(inspect)
    if (missing !== null) {
        return {
            ok: false,
            kind: 'unavailable',
            field: missing,
            message: `Process engine inspect did not report hardening field ${missing}`,
        }
    }
    if (inspect.privileged !== false) {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'privileged',
            message: 'Process engine reported a privileged container',
        }
    }
    if (inspect.readonlyRootfs !== true) {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'readonlyRootfs',
            message: 'Process engine reported a writable root filesystem',
        }
    }
    if (!hasAllCapability(inspect.capDrop ?? [])) {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'capDrop',
            message: 'Process engine did not drop ALL capabilities',
        }
    }
    if ((inspect.capAdd ?? []).length > 0) {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'capAdd',
            message: 'Process engine added Linux capabilities',
        }
    }
    const securityOpt = inspect.securityOpt ?? []
    if (
        !securityOpt.some((item) => /no-new-privileges/i.test(item)) ||
        securityOpt.some((item) => /unconfined/i.test(item))
    ) {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'securityOpt',
            message: 'Process engine security options are not hardened',
        }
    }
    if (inspect.seccompProfile !== 'RuntimeDefault') {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'seccompProfile',
            message:
                inspect.seccompProfile === undefined
                    ? 'Process engine inspect did not report the seccomp profile'
                    : 'Process engine did not enforce the RuntimeDefault seccomp profile',
        }
    }
    const parsedUser =
        typeof inspect.user === 'string'
            ? /^(\d+)(?::(\d+))?$/.exec(inspect.user)
            : null
    if (
        parsedUser === null ||
        Number(parsedUser[1]) <= 0 ||
        (parsedUser[2] !== undefined && Number(parsedUser[2]) <= 0) ||
        Number(parsedUser[1]) !== policy.runAsUid ||
        (parsedUser[2] !== undefined
            ? Number(parsedUser[2])
            : policy.runAsUid) !== policy.runAsGid
    ) {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'user',
            message:
                'Process engine did not apply the configured non-root user',
        }
    }
    if (inspect.networkMode !== input.expectedNetwork) {
        return {
            ok: false,
            kind: 'mismatch',
            field: 'networkMode',
            message: 'Process engine did not use the workload network',
        }
    }
    return { ok: true }
}

export type ProcessPolicyUpdateRefusal = {
    readonly reason:
        'hardening_policy_weakening_forbidden' | 'capabilities_drop_required'
    readonly field: string
    readonly message: string
    readonly details: Record<string, unknown>
}

export type ProcessPolicyUpdateInputLike = {
    readonly maxChildren?: number
    readonly createRateLimitPerMinute?: number
    readonly killSwitch?: boolean
    readonly execEnabled?: boolean
    readonly execRequiresApproval?: boolean
    readonly taskCommandAllowlist?: readonly string[] | null
    readonly maxCpuNano?: number
    readonly maxMemoryBytes?: number
    readonly runAsUid?: number
    readonly runAsGid?: number
    readonly privileged?: boolean
    readonly capabilitiesDrop?: readonly string[]
    readonly capabilitiesAdd?: readonly string[]
    readonly readonlyRootfs?: boolean
    readonly noNewPrivileges?: boolean
    readonly seccompProfile?: string
    readonly revision?: number
}

/**
 * Reject any policy update that weakens the mandatory hardening posture.
 * Safe updates to base quotas/limits and valid hardening fields pass.
 */
export function checkProcessPolicyUpdate(
    input: ProcessPolicyUpdateInputLike | RuntimeProcessPolicy
): ProcessPolicyUpdateRefusal | null {
    const weakening = (
        field: string,
        message: string
    ): ProcessPolicyUpdateRefusal => ({
        reason: 'hardening_policy_weakening_forbidden',
        field,
        message,
        details: hardeningDetails(field),
    })
    if (input.runAsUid !== undefined && input.runAsUid <= 0) {
        return weakening(
            'runAsUid',
            'Process policy cannot run as root (uid must be > 0)'
        )
    }
    if (input.runAsGid !== undefined && input.runAsGid <= 0) {
        return weakening(
            'runAsGid',
            'Process policy cannot run as root (gid must be > 0)'
        )
    }
    if (input.privileged === true) {
        return weakening(
            'privileged',
            'Process policy cannot enable privileged containers'
        )
    }
    if (
        input.capabilitiesAdd !== undefined &&
        input.capabilitiesAdd.length > 0
    ) {
        return weakening(
            'capabilitiesAdd',
            'Process policy cannot add Linux capabilities'
        )
    }
    if (input.readonlyRootfs === false) {
        return weakening(
            'readonlyRootfs',
            'Process policy must keep the root filesystem read-only'
        )
    }
    if (input.noNewPrivileges === false) {
        return weakening(
            'noNewPrivileges',
            'Process policy must keep no-new-privileges enabled'
        )
    }
    if (
        input.seccompProfile !== undefined &&
        input.seccompProfile !== 'RuntimeDefault'
    ) {
        return weakening(
            'seccompProfile',
            'Process policy must keep the RuntimeDefault seccomp profile'
        )
    }
    if (
        input.capabilitiesDrop !== undefined &&
        !hasAllCapability(input.capabilitiesDrop)
    ) {
        return {
            reason: 'capabilities_drop_required',
            field: 'capabilitiesDrop',
            message: 'Process policy must drop ALL Linux capabilities',
            details: hardeningDetails('capabilitiesDrop'),
        }
    }
    return null
}
