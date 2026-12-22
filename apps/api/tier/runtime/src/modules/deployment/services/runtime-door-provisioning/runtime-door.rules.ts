import { createHash } from 'node:crypto'

import {
    buildWorkloadHardening,
    kubernetesHardening,
    nomadHardeningFields,
} from '../../../runners/base/workload-hardening'

import {
    dependencyMissing,
    EGRESS_POLICY_MANUAL_PATH,
    KUBERNETES_MANUAL_PATH,
    KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
    NOMAD_RUNTIME_DOOR_MANUAL_PATH,
    PDB_MANUAL_PATH,
    provisioningRefused,
    type RuntimeDoorProvider,
} from './runtime-door-provisioning.errors'

export const RUNTIME_DOOR_MANAGED_BY = 'runtime_app_door'

export type RuntimeDoorResourceKind =
    | 'deployment'
    | 'job'
    | 'service'
    | 'network_policy'
    | 'pod_disruption_budget'
    | 'daemonset'
    | 'config_map'
    | 'nomad_job'
    | 'host_volume'

export type RuntimeDoorScope = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly workloadId: string
}

export type RuntimePlacement = {
    readonly provider: RuntimeDoorProvider
    readonly clusterId: string
    readonly namespace: string
    readonly datacenter: string
}

export type RuntimeResourceStatus =
    | 'pending'
    | 'provisioned'
    | 'active'
    | 'failed'
    | 'deleted'
    | 'unknown'
    | 'refused'

export type RuntimeResourceObservation = {
    readonly status: RuntimeResourceStatus
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly externalVersion: string | null
    readonly lastError: string | null
    readonly detail: Record<string, unknown>
}

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const NOMAD_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
const PLACEMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const MAX_DETAIL_STRING = 500
const MAX_NAME_LENGTH = 63

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function stringField(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    const value = record?.[key]
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number | null {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function canonicalJson(value: unknown): string {
    const normalize = (entry: unknown): unknown => {
        if (Array.isArray(entry)) return entry.map(normalize)
        if (entry !== null && typeof entry === 'object') {
            return Object.fromEntries(
                Object.entries(entry as Record<string, unknown>)
                    .filter(([, item]) => item !== undefined)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([key, item]) => [key, normalize(item)])
            )
        }
        return entry
    }
    return JSON.stringify(normalize(value))
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

export function specHashOf(manifest: Record<string, unknown>): string {
    return sha256Hex(canonicalJson(manifest))
}

export function requestHashOf(input: {
    readonly operation: string
    readonly deploymentId: string
    readonly provider: RuntimeDoorProvider
    readonly payload: unknown
}): string {
    return sha256Hex(
        canonicalJson({
            operation: input.operation,
            deploymentId: input.deploymentId,
            provider: input.provider,
            payload: input.payload,
        })
    )
}

export function normalizeIdempotencyKey(value: string | undefined): string {
    const key = (value ?? '').trim()
    if (key.length < 1 || key.length > 200) {
        throw provisioningRefused(
            'invalid_config',
            'idempotencyKey must be between 1 and 200 characters'
        )
    }
    return key
}

const SENSITIVE_KEY =
    /token|secret|password|credential|kubeconfig|authorization|^env$|environment/i

/** Bounded redaction for operation detail metadata; secrets never persist. */
export function redactDetail(
    detail: Record<string, unknown> | null | undefined,
    depth = 0
): Record<string, unknown> | null {
    if (detail === null || detail === undefined) return null
    if (depth > 4) return { truncated: true }
    const output: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(detail)) {
        if (SENSITIVE_KEY.test(key)) continue
        if (typeof value === 'string') {
            output[key] = value.slice(0, MAX_DETAIL_STRING)
        } else if (
            typeof value === 'number' ||
            typeof value === 'boolean' ||
            value === null
        ) {
            output[key] = value
        } else if (Array.isArray(value)) {
            output[key] = value
                .slice(0, 50)
                .map((item) =>
                    typeof item === 'object' && item !== null
                        ? redactDetail(
                              item as Record<string, unknown>,
                              depth + 1
                          )
                        : typeof item === 'string'
                          ? item.slice(0, MAX_DETAIL_STRING)
                          : item
                )
        } else if (typeof value === 'object') {
            output[key] = redactDetail(
                value as Record<string, unknown>,
                depth + 1
            )
        }
    }
    return output
}

// ─── Names, labels, ownership and namespace binding ─────────────────────────

export function sanitizeLabelValue(value: string): string {
    const normalized = value
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^[^A-Za-z0-9]+/, '')
        .replace(/[^A-Za-z0-9]+$/, '')
        .slice(0, 63)
    return normalized === '' ? 'unknown' : normalized
}

function assertDnsLabel(
    value: string,
    field: string,
    maxLength = MAX_NAME_LENGTH
): void {
    if (
        value.length === 0 ||
        value.length > maxLength ||
        !DNS_LABEL.test(value)
    ) {
        throw provisioningRefused(
            'name_invalid',
            `${field} must be a DNS-1123 label (lowercase letters, digits and '-', at most ${String(maxLength)} characters; got '${value}')`
        )
    }
}

function assertNamespace(value: string): string {
    if (value.length === 0 || value.length > 63 || !DNS_LABEL.test(value)) {
        throw provisioningRefused(
            'namespace_invalid',
            `namespace must be a DNS-1123 label (lowercase letters, digits and '-', at most 63 characters; got '${value}')`
        )
    }
    return value
}

function assertNomadName(value: string, field: string): void {
    if (value.length === 0 || value.length > 128 || !NOMAD_NAME.test(value)) {
        throw provisioningRefused(
            'name_invalid',
            `${field} must use letters, digits, '_' or '-' and start with a letter or digit (got '${value}')`
        )
    }
}

export function sanitizeDnsLabel(
    value: string,
    fallback = 'app',
    maxLength = MAX_NAME_LENGTH
): string {
    const normalized = value
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, maxLength)
        .replace(/-+$/g, '')
    return normalized === ''
        ? sanitizeDnsLabelSyncHash(fallback, maxLength)
        : normalized
}

function sanitizeDnsLabelSyncHash(value: string, maxLength: number): string {
    const digest = sha256Hex(value).slice(0, 8)
    return `app-${digest}`.slice(0, maxLength)
}

function shortId(value: string): string {
    const clean = value.toLowerCase().replace(/[^a-z0-9]/g, '')
    return clean.slice(0, 8) !== ''
        ? clean.slice(0, 8)
        : sha256Hex(value).slice(0, 8)
}

export function sanitizeNomadJobName(value: string, fallback = 'app'): string {
    const normalized = value
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .replace(/^[^A-Za-z0-9]+/, '')
        .replace(/[^A-Za-z0-9]+$/, '')
        .slice(0, 128)
    return normalized === '' ? fallback : normalized
}

/** Deterministic, tenant-scoped external resource name for a deployment scope. */
export function deriveRuntimeResourceName(input: {
    readonly scope: RuntimeDoorScope
    readonly provider: RuntimeDoorProvider
    readonly resourceKind: RuntimeDoorResourceKind
}): string {
    const { scope, provider, resourceKind } = input
    if (provider === 'nomad') {
        if (resourceKind === 'host_volume') return 'deployer-runtime'
        return sanitizeNomadJobName(
            `app-${shortId(scope.serviceId)}-${shortId(scope.deploymentId)}`
        )
    }
    if (resourceKind === 'daemonset' || resourceKind === 'config_map') {
        return 'deployer-runtime-door'
    }
    const base = `app-${shortId(scope.serviceId)}-${shortId(scope.deploymentId)}`
    const suffix =
        resourceKind === 'job'
            ? '-job'
            : resourceKind === 'network_policy'
              ? '-net'
              : resourceKind === 'pod_disruption_budget'
                ? '-pdb'
                : resourceKind === 'service'
                  ? '-svc'
                  : ''
    return sanitizeDnsLabel(`${base}${suffix}`, base, 63)
}

export function runtimeSelectorLabels(
    scope: RuntimeDoorScope
): Record<string, string> {
    return {
        'deployer.managed': 'true',
        'deployer.managed_by': RUNTIME_DOOR_MANAGED_BY,
        'deployer.organization_id': sanitizeLabelValue(scope.organizationId),
        'deployer.project_id': sanitizeLabelValue(scope.projectId ?? 'none'),
        'deployer.service_id': sanitizeLabelValue(scope.serviceId),
        'deployer.deployment_id': sanitizeLabelValue(scope.deploymentId),
        'deployer.workload_id': sanitizeLabelValue(scope.workloadId),
    }
}

/** Server-derived ownership labels; caller input cannot set or override them. */
export function runtimeOwnershipLabels(input: {
    readonly scope: RuntimeDoorScope
    readonly resourceKind: RuntimeDoorResourceKind
    readonly resourceName: string
}): Record<string, string> {
    return {
        ...runtimeSelectorLabels(input.scope),
        'deployer.environment': sanitizeLabelValue(input.scope.environment),
        'deployer.resource_kind': sanitizeLabelValue(input.resourceKind),
        'deployer.resource_name': sanitizeLabelValue(input.resourceName),
    }
}

export type OwnershipConflict = {
    readonly field: string
    readonly expected: string
    readonly actual: string | null
}

export function ownershipConflictOf(input: {
    readonly existingLabels: Readonly<Record<string, string>> | null | undefined
    readonly scope: RuntimeDoorScope
    readonly resourceKind?: RuntimeDoorResourceKind
    readonly resourceName?: string
}): OwnershipConflict | null {
    const labels = input.existingLabels ?? {}
    if (labels['deployer.managed'] !== 'true') {
        return {
            field: 'deployer.managed',
            expected: 'true',
            actual: labels['deployer.managed'] ?? null,
        }
    }
    if (labels['deployer.managed_by'] !== RUNTIME_DOOR_MANAGED_BY) {
        return {
            field: 'deployer.managed_by',
            expected: RUNTIME_DOOR_MANAGED_BY,
            actual: labels['deployer.managed_by'] ?? null,
        }
    }
    const expected: Record<string, string> = {
        'deployer.organization_id': sanitizeLabelValue(
            input.scope.organizationId
        ),
        'deployer.project_id': sanitizeLabelValue(
            input.scope.projectId ?? 'none'
        ),
        'deployer.service_id': sanitizeLabelValue(input.scope.serviceId),
        'deployer.deployment_id': sanitizeLabelValue(input.scope.deploymentId),
    }
    for (const [key, value] of Object.entries(expected)) {
        if (labels[key] !== value) {
            return {
                field: key,
                expected: value,
                actual: labels[key] ?? null,
            }
        }
    }
    return null
}

export function assertOwnershipLabels(input: {
    readonly existingLabels: Readonly<Record<string, string>> | null | undefined
    readonly scope: RuntimeDoorScope
    readonly provider: RuntimeDoorProvider
    readonly resourceKind: RuntimeDoorResourceKind
    readonly resourceName: string
}): void {
    const conflict = ownershipConflictOf(input)
    if (conflict === null) return
    throw provisioningRefused(
        'ownership_conflict',
        `Existing ${input.provider} ${input.resourceKind} '${input.resourceName}' is not owned by organization '${input.scope.organizationId}' service '${input.scope.serviceId}' deployment '${input.scope.deploymentId}' (label ${conflict.field} is ${JSON.stringify(conflict.actual)}, expected ${JSON.stringify(conflict.expected)}); refusing to overwrite or delete it`,
        {
            dependency: null,
            manualPath:
                input.provider === 'kubernetes'
                    ? KUBERNETES_MANUAL_PATH
                    : NOMAD_MANUAL_PATH,
            details: {
                field: conflict.field,
                expected: conflict.expected,
                actual: conflict.actual,
                resourceKind: input.resourceKind,
                resourceName: input.resourceName,
            },
        }
    )
}

export function runtimeDoorOwnershipLabels(
    resourceKind: 'daemonset' | 'configmap' | 'host_volume',
    resourceName: string
): Record<string, string> {
    return {
        'deployer.managed': 'true',
        'deployer.managed_by': RUNTIME_DOOR_MANAGED_BY,
        'deployer.resource_kind': sanitizeLabelValue(resourceKind),
        'deployer.resource_name': sanitizeLabelValue(resourceName),
    }
}

export function assertRuntimeDoorOwnership(input: {
    readonly existingLabels: Readonly<Record<string, string>> | null | undefined
    readonly resourceKind: 'daemonset' | 'configmap'
    readonly resourceName: string
}): void {
    const labels = input.existingLabels ?? {}
    if (
        labels['deployer.managed'] === 'true' &&
        labels['deployer.managed_by'] === RUNTIME_DOOR_MANAGED_BY
    ) {
        return
    }
    throw provisioningRefused(
        'ownership_conflict',
        `Existing Kubernetes ${input.resourceKind} '${input.resourceName}' is not managed by ${RUNTIME_DOOR_MANAGED_BY}; refusing to overwrite it`,
        {
            dependency: null,
            manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
            details: {
                resourceKind: input.resourceKind,
                resourceName: input.resourceName,
                actualManaged: labels['deployer.managed'] ?? null,
                actualManagedBy: labels['deployer.managed_by'] ?? null,
            },
        }
    )
}

export function boundKubernetesNamespace(input: {
    readonly boundNamespace: string
    readonly requestedNamespace?: string | undefined
}): string {
    const allowed = input.boundNamespace.trim()
    const requested = (input.requestedNamespace ?? '').trim()
    if (allowed === '') {
        throw dependencyMissing({
            dependency: 'kubernetes-namespace',
            manualPath: KUBERNETES_MANUAL_PATH,
            reason: 'The resolved Kubernetes cluster has no configured namespace',
        })
    }
    assertNamespace(allowed)
    if (requested !== '' && requested !== allowed) {
        throw provisioningRefused(
            'namespace_not_allowed',
            `namespace '${requested}' is outside the resolved Kubernetes cluster namespace '${allowed}'`,
            {
                dependency: 'kubernetes-namespace',
                manualPath: `Use namespace '${allowed}' or update the cluster namespace in the cluster registry.`,
                details: { requested, allowed },
            }
        )
    }
    return allowed
}

export function boundNomadNamespace(input: {
    readonly configuredNamespace: string | null | undefined
    readonly requestedNamespace?: string | undefined
}): string {
    const allowed = (input.configuredNamespace?.trim() || 'default').trim()
    const requested = (input.requestedNamespace ?? '').trim()
    if (allowed.length > 128 || !NOMAD_NAME.test(allowed)) {
        throw provisioningRefused(
            'namespace_invalid',
            `Nomad namespace '${allowed}' is not valid`
        )
    }
    if (requested !== '' && requested !== allowed) {
        throw provisioningRefused(
            'namespace_not_allowed',
            `namespace '${requested}' is outside the resolved Nomad namespace '${allowed}'`,
            {
                dependency: 'NOMAD_NAMESPACE',
                manualPath: NOMAD_MANUAL_PATH,
                details: { requested, allowed },
            }
        )
    }
    if (requested !== '') assertNomadName(requested, 'namespace')
    return allowed
}

export function boundNomadDatacenter(input: {
    readonly configuredDatacenter: string
    readonly requestedDatacenter?: string | undefined
}): string {
    const requested = (input.requestedDatacenter ?? '').trim()
    const value =
        requested !== '' ? requested : input.configuredDatacenter.trim()
    if (value === '' || value.length > 128 || !NOMAD_NAME.test(value)) {
        throw provisioningRefused(
            'name_invalid',
            `Nomad datacenter '${value}' is not valid`
        )
    }
    return value
}

export function validatePlacementId(value: string, field: string): string {
    const trimmed = value.trim()
    if (
        trimmed.length === 0 ||
        trimmed.length > 128 ||
        !PLACEMENT_ID.test(trimmed)
    ) {
        throw provisioningRefused(
            'name_invalid',
            `${field} '${value}' is not a valid placement identifier`
        )
    }
    return trimmed
}

export function validateRuntimeDoorHostPath(value: string): string {
    const trimmed = value.trim()
    if (
        !trimmed.startsWith('/') ||
        trimmed.includes('..') ||
        /\s/.test(trimmed)
    ) {
        throw provisioningRefused(
            'runtime_door_invalid',
            `kubernetes runtime socket door hostPath ${JSON.stringify(value)} must be an absolute path without whitespace or '..'`,
            {
                dependency: 'kubernetes-runtime-door-host-path',
                manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
                details: { hostPath: value },
            }
        )
    }
    return trimmed
}

// ─── Egress policy + NetworkPolicy ───────────────────────────────────────────

export type RuntimeEgressMode = 'none' | 'static' | 'platform'

export type RuntimeEgressPolicy = {
    readonly mode: RuntimeEgressMode
    readonly staticDestinations?: readonly string[] | undefined
    readonly dnsResolvers?: readonly string[] | undefined
    readonly interfaceName?: string | null | undefined
    readonly custom?: Readonly<Record<string, unknown>> | null | undefined
}

export type NormalizedEgressPolicy = {
    readonly mode: RuntimeEgressMode
    readonly staticDestinations: readonly string[]
    readonly dnsResolvers: readonly string[]
}

export type RuntimeNetworkPolicyPort = {
    readonly protocol?: 'TCP' | 'UDP' | 'SCTP' | undefined
    readonly port: number | string
    readonly endPort?: number | undefined
}

export type RuntimeNetworkPolicyInput = {
    readonly name: string
    readonly namespace: string
    readonly labels?: Readonly<Record<string, string>> | undefined
    readonly selector: Readonly<Record<string, string>>
    readonly ingressPorts?: readonly RuntimeNetworkPolicyPort[] | undefined
    readonly peers?: readonly Readonly<Record<string, unknown>>[] | undefined
    readonly egress: RuntimeEgressPolicy
    readonly projectId?: string | null | undefined
    readonly staticPorts?: readonly RuntimeNetworkPolicyPort[] | undefined
}

function parseIpv4(value: string): readonly number[] | null {
    const parts = value.split('.')
    if (parts.length !== 4) return null
    const octets: number[] = []
    for (const part of parts) {
        if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null
        const octet = Number(part)
        if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null
        octets.push(octet)
    }
    return octets
}

/** Strict IPv4 CIDR parser for NetworkPolicy ipBlock destinations. */
export function parseIpv4Cidr(
    value: string,
    options: { readonly allowBareIp?: boolean } = {}
): string | null {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const [address, prefixText, ...rest] = trimmed.split('/')
    if (address === undefined || rest.length > 0) return null
    const octets = parseIpv4(address)
    if (octets === null) return null
    if (prefixText === undefined) {
        if (options.allowBareIp !== true) return null
        return `${octets.join('.')}/32`
    }
    if (!/^(0|[1-9]\d?)$/.test(prefixText)) return null
    const prefix = Number(prefixText)
    if (prefix < 0 || prefix > 32) return null
    if (prefix === 0) return null
    return `${octets.join('.')}/${String(prefix)}`
}

function validatePort(
    input: RuntimeNetworkPolicyPort,
    field: string
): Record<string, unknown> {
    const protocol = input.protocol ?? 'TCP'
    if (protocol !== 'TCP' && protocol !== 'UDP' && protocol !== 'SCTP') {
        throw provisioningRefused(
            'invalid_config',
            `${field}.protocol must be TCP, UDP or SCTP (got '${String(protocol)}')`
        )
    }
    if (
        typeof input.port === 'number' &&
        (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
    ) {
        throw provisioningRefused(
            'invalid_config',
            `${field}.port must be an integer between 1 and 65535`
        )
    }
    if (typeof input.port === 'string' && input.port.trim() === '') {
        throw provisioningRefused(
            'invalid_config',
            `${field}.port must be a port number or named port`
        )
    }
    return {
        protocol,
        port: typeof input.port === 'string' ? input.port.trim() : input.port,
        ...(input.endPort === undefined ? {} : { endPort: input.endPort }),
    }
}

function egressInvalid(
    reason: string,
    details: Record<string, unknown> = {}
): never {
    throw provisioningRefused('egress_policy_invalid', reason, {
        dependency: 'egress-policy',
        manualPath: EGRESS_POLICY_MANUAL_PATH,
        details,
    })
}

export function validateEgressPolicy(
    policy: RuntimeEgressPolicy
): NormalizedEgressPolicy {
    const record = policy as unknown as Record<string, unknown>
    const allowedKeys = new Set([
        'mode',
        'staticDestinations',
        'dnsResolvers',
        'interfaceName',
        'custom',
    ])
    for (const key of Object.keys(record)) {
        if (!allowedKeys.has(key)) {
            egressInvalid(
                `Unsupported network egress policy field '${key}'; only mode, staticDestinations, dnsResolvers are supported`,
                { field: key }
            )
        }
    }
    const interfaceName = policy.interfaceName
    if (typeof interfaceName === 'string' && interfaceName.trim() !== '') {
        egressInvalid(
            `Network egress policy interfaceName '${interfaceName}' cannot be expressed in a Kubernetes NetworkPolicy`,
            { field: 'interfaceName' }
        )
    }
    if (
        policy.custom !== undefined &&
        policy.custom !== null &&
        Object.keys(policy.custom).length > 0
    ) {
        egressInvalid(
            'Custom network egress policy fields cannot be expressed in a Kubernetes NetworkPolicy',
            { field: 'custom' }
        )
    }
    const mode = policy.mode
    if (mode !== 'none' && mode !== 'static' && mode !== 'platform') {
        egressInvalid(
            `Unsupported network egress policy mode '${String(mode)}'; expected none, static or platform`,
            { field: 'mode', mode: String(mode) }
        )
    }
    const rawDestinations = policy.staticDestinations ?? []
    const rawResolvers = policy.dnsResolvers ?? []
    if (!Array.isArray(rawDestinations)) {
        egressInvalid('staticDestinations must be an array of IPv4 CIDRs', {
            field: 'staticDestinations',
        })
    }
    if (!Array.isArray(rawResolvers)) {
        egressInvalid(
            'dnsResolvers must be an array of IPv4 addresses or CIDRs',
            {
                field: 'dnsResolvers',
            }
        )
    }
    const staticDestinations: string[] = []
    for (const entry of rawDestinations) {
        if (typeof entry !== 'string') {
            egressInvalid(
                'Every static destination must be a string IPv4 CIDR',
                {
                    field: 'staticDestinations',
                }
            )
        }
        const cidr = parseIpv4Cidr(entry)
        if (cidr === null) {
            egressInvalid(
                `static destination '${entry}' must be a valid IPv4 CIDR without 0.0.0.0/0 (got '${entry}')`,
                { field: 'staticDestinations', value: entry }
            )
        }
        staticDestinations.push(cidr)
    }
    const dnsResolvers: string[] = []
    for (const entry of rawResolvers) {
        if (typeof entry !== 'string') {
            egressInvalid(
                'Every DNS resolver must be a string IPv4 address or CIDR',
                {
                    field: 'dnsResolvers',
                }
            )
        }
        const cidr = parseIpv4Cidr(entry, { allowBareIp: true })
        if (cidr === null) {
            egressInvalid(
                `DNS resolver '${entry}' must be a valid IPv4 address or CIDR (got '${entry}')`,
                { field: 'dnsResolvers', value: entry }
            )
        }
        dnsResolvers.push(cidr)
    }
    if (mode === 'static' && staticDestinations.length === 0) {
        egressInvalid(
            'Network egress policy mode static requires a non-empty staticDestinations list of valid IPv4 CIDRs',
            { field: 'staticDestinations', mode }
        )
    }
    if (mode === 'none' && staticDestinations.length > 0) {
        egressInvalid(
            'Network egress policy mode none denies all egress and cannot carry staticDestinations; use mode static',
            { field: 'staticDestinations', mode }
        )
    }
    if (mode === 'none' && dnsResolvers.length > 0) {
        egressInvalid(
            'Network egress policy mode none denies all egress and cannot carry dnsResolvers; use mode static or platform',
            { field: 'dnsResolvers', mode }
        )
    }
    return { mode, staticDestinations, dnsResolvers }
}

const DEFAULT_STATIC_PORTS: readonly RuntimeNetworkPolicyPort[] = [
    { protocol: 'TCP', port: 443 },
    { protocol: 'TCP', port: 80 },
]

function dnsEgressRules(
    dnsResolvers: readonly string[]
): Record<string, unknown>[] {
    const ports = [
        { protocol: 'UDP', port: 53 },
        { protocol: 'TCP', port: 53 },
    ]
    if (dnsResolvers.length > 0) {
        return dnsResolvers.map((cidr) => ({
            to: [{ ipBlock: { cidr } }],
            ports,
        }))
    }
    return [
        {
            to: [
                {
                    namespaceSelector: {
                        matchLabels: {
                            'kubernetes.io/metadata.name': 'kube-system',
                        },
                    },
                },
            ],
            ports,
        },
    ]
}

/**
 * Default-deny Ingress + Egress NetworkPolicy builder.
 *
 * - Ingress is deny-all unless explicit peers/ports are supplied; `from: []`
 *   is never emitted (which Kubernetes would treat as allow-all).
 * - Egress `none` is strict deny-all: no allow rules are emitted, including
 *   DNS; workloads in this mode need no DNS or must switch to static/platform.
 * - Egress `static` allows only the validated IPv4 CIDRs (never 0.0.0.0/0)
 *   plus DNS (configured resolvers, else kube-system).
 * - Egress `platform` allows DNS, same-namespace sibling pods carrying the same
 *   deployer.project_id label, and optional validated static CIDRs. Platform
 *   NAT/peering cannot be expressed by a pod NetworkPolicy and is NOT silently
 *   granted; operators add explicit staticDestinations when needed.
 */
export function buildRuntimeNetworkPolicy(
    input: RuntimeNetworkPolicyInput
): Record<string, unknown> {
    assertDnsLabel(input.name, 'metadata.name')
    assertNamespace(input.namespace)
    const normalized = validateEgressPolicy(input.egress)
    const ports = input.ingressPorts ?? []
    const peers = input.peers ?? []
    const ingress: Record<string, unknown>[] = []
    if (ports.length > 0 || peers.length > 0) {
        const rule: Record<string, unknown> = {}
        if (peers.length > 0) {
            rule.from = peers.map((peer) => ({ ...peer }))
        }
        if (ports.length > 0) {
            rule.ports = ports.map((port, index) =>
                validatePort(port, `ingressPorts[${String(index)}]`)
            )
        }
        ingress.push(rule)
    }
    const egress: Record<string, unknown>[] = []
    if (normalized.mode === 'static' || normalized.mode === 'platform') {
        egress.push(...dnsEgressRules(normalized.dnsResolvers))
    }
    if (normalized.mode === 'platform') {
        const projectId = input.projectId?.trim() ?? ''
        if (projectId === '') {
            egressInvalid(
                'Network egress policy mode platform requires the deployment projectId to allow same-project sibling pods',
                { field: 'projectId', mode: 'platform' }
            )
        }
        const projectLabel = sanitizeLabelValue(projectId)
        const projectPodLabels = {
            'deployer.managed': 'true',
            'deployer.managed_by': RUNTIME_DOOR_MANAGED_BY,
            'deployer.project_id': projectLabel,
        }
        egress.push({
            to: [
                { podSelector: { matchLabels: projectPodLabels } },
                {
                    namespaceSelector: {
                        matchLabels: projectPodLabels,
                    },
                    podSelector: { matchLabels: projectPodLabels },
                },
            ],
        })
    }
    if (normalized.staticDestinations.length > 0) {
        const staticPorts = (input.staticPorts ?? DEFAULT_STATIC_PORTS).map(
            (port, index) => validatePort(port, `staticPorts[${String(index)}]`)
        )
        for (const cidr of normalized.staticDestinations) {
            egress.push({
                to: [{ ipBlock: { cidr } }],
                ports: staticPorts,
            })
        }
    }
    return {
        apiVersion: 'networking.k8s.io/v1',
        kind: 'NetworkPolicy',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels: { ...(input.labels ?? {}) },
        },
        spec: {
            podSelector: { matchLabels: { ...input.selector } },
            policyTypes: ['Ingress', 'Egress'],
            ingress,
            egress,
        },
    }
}

// ─── PodDisruptionBudget ─────────────────────────────────────────────────────

export type PdbValue = number | `${number}%`

export type RuntimePodDisruptionBudgetInput = {
    readonly name: string
    readonly namespace: string
    readonly labels?: Readonly<Record<string, string>> | undefined
    readonly selector: Readonly<Record<string, string>>
    readonly replicas: number | null | undefined
    readonly minAvailable?: PdbValue | undefined
    readonly maxUnavailable?: PdbValue | undefined
}

function pdbInvalid(reason: string, details: Record<string, unknown>): never {
    throw provisioningRefused('pdb_invalid', reason, {
        dependency: null,
        manualPath: PDB_MANUAL_PATH,
        details,
    })
}

function validatePdbValue(input: {
    readonly field: 'minAvailable' | 'maxUnavailable'
    readonly value: PdbValue
    readonly replicas: number
}): number | string {
    const { field, value, replicas } = input
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
            pdbInvalid(
                `PodDisruptionBudget ${field}=${String(value)} must be a non-negative integer or percentage string`,
                { field, value }
            )
        }
        if (value > replicas) {
            pdbInvalid(
                `PodDisruptionBudget ${field}=${String(value)} exceeds replicas=${String(replicas)}`,
                { field, value, replicas }
            )
        }
        return value
    }
    if (typeof value !== 'string' || !/^(?:0|100|[1-9]\d?)%$/.test(value)) {
        pdbInvalid(
            `PodDisruptionBudget ${field}=${JSON.stringify(value)} must be a 0-100 integer percentage such as '50%'`,
            { field, value: String(value) }
        )
    }
    const percent = Number(value.slice(0, -1))
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
        pdbInvalid(
            `PodDisruptionBudget ${field}=${JSON.stringify(value)} must be between 0% and 100%`,
            { field, value }
        )
    }
    if (replicas === 0 && percent !== 0) {
        pdbInvalid(
            `PodDisruptionBudget ${field}=${JSON.stringify(value)} is invalid when replicas=0; only 0 or 0% is allowed`,
            { field, value, replicas }
        )
    }
    return value
}

export function buildRuntimePodDisruptionBudget(
    input: RuntimePodDisruptionBudgetInput
): Record<string, unknown> {
    assertDnsLabel(input.name, 'metadata.name')
    assertNamespace(input.namespace)
    const replicas = input.replicas
    if (
        replicas === undefined ||
        replicas === null ||
        !Number.isFinite(replicas) ||
        !Number.isInteger(replicas) ||
        replicas < 0
    ) {
        throw provisioningRefused(
            'pdb_replicas_unknown',
            `PodDisruptionBudget requires a known non-negative integer replica count (got ${String(replicas)})`,
            {
                dependency: null,
                manualPath: PDB_MANUAL_PATH,
                details: { field: 'replicas', replicas: replicas ?? null },
            }
        )
    }
    if (
        input.minAvailable !== undefined &&
        input.maxUnavailable !== undefined
    ) {
        pdbInvalid(
            'PodDisruptionBudget must set exactly one of minAvailable or maxUnavailable, not both',
            { fields: ['minAvailable', 'maxUnavailable'] }
        )
    }
    let specValue: {
        readonly field: 'minAvailable' | 'maxUnavailable'
        readonly value: number | string
    }
    if (input.minAvailable !== undefined) {
        specValue = {
            field: 'minAvailable',
            value: validatePdbValue({
                field: 'minAvailable',
                value: input.minAvailable,
                replicas,
            }),
        }
    } else if (input.maxUnavailable !== undefined) {
        specValue = {
            field: 'maxUnavailable',
            value: validatePdbValue({
                field: 'maxUnavailable',
                value: input.maxUnavailable,
                replicas,
            }),
        }
    } else {
        specValue = {
            field: 'minAvailable',
            value: replicas > 1 ? replicas - 1 : 0,
        }
    }
    return {
        apiVersion: 'policy/v1',
        kind: 'PodDisruptionBudget',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels: { ...(input.labels ?? {}) },
        },
        spec: {
            [specValue.field]: specValue.value,
            selector: { matchLabels: { ...input.selector } },
        },
    }
}

// ─── Kubernetes workload manifests ───────────────────────────────────────────

export type RuntimeContainerPort = {
    readonly name?: string | null | undefined
    readonly containerPort: number
    readonly protocol?: 'TCP' | 'UDP' | 'SCTP' | undefined
}

export type RuntimeProbeSpec = {
    readonly path?: string | undefined
    readonly port?: number | string | undefined
    readonly scheme?: 'HTTP' | 'HTTPS' | undefined
    readonly host?: string | undefined
    readonly command?: readonly string[] | undefined
    readonly initialDelaySeconds?: number | undefined
    readonly periodSeconds?: number | undefined
    readonly timeoutSeconds?: number | undefined
    readonly failureThreshold?: number | undefined
    readonly successThreshold?: number | undefined
}

export type RuntimeProbes = {
    readonly liveness?: RuntimeProbeSpec | undefined
    readonly readiness?: RuntimeProbeSpec | undefined
    readonly startup?: RuntimeProbeSpec | undefined
}

export type RuntimeServiceSpec = {
    readonly type?: 'ClusterIP' | 'NodePort' | undefined
    readonly port?: number | undefined
    readonly targetPort?: number | string | undefined
    readonly nodePort?: number | undefined
    readonly protocol?: 'TCP' | 'UDP' | 'SCTP' | undefined
    readonly name?: string | undefined
}

export type RuntimePlacementJobSpec = {
    readonly image?: string | undefined
    readonly command?: readonly string[] | undefined
    readonly args?: readonly string[] | undefined
    readonly env?: Readonly<Record<string, string>> | undefined
    readonly backoffLimit?: number | undefined
    readonly activeDeadlineSeconds?: number | undefined
    readonly ttlSecondsAfterFinished?: number | undefined
}

export type RuntimeNetworkPolicySpec = {
    readonly egress?: RuntimeEgressPolicy | undefined
    readonly ingressPorts?: readonly RuntimeNetworkPolicyPort[] | undefined
    readonly peers?: readonly Readonly<Record<string, unknown>>[] | undefined
    readonly enabled?: boolean | undefined
}

export type RuntimePodDisruptionBudgetSpec = {
    readonly minAvailable?: PdbValue | undefined
    readonly maxUnavailable?: PdbValue | undefined
}

export type RuntimeDeploymentSecurity = {
    readonly uid?: number | undefined
    readonly gid?: number | undefined
}

export type RuntimeDeploymentSpec = {
    readonly image: string
    readonly command?: readonly string[] | null | undefined
    readonly args?: readonly string[] | null | undefined
    readonly env?: Readonly<Record<string, string>> | null | undefined
    readonly replicas: number
    readonly ports?: readonly RuntimeContainerPort[] | null | undefined
    readonly probes?: RuntimeProbes | null | undefined
    readonly resources?:
        | {
              readonly requests?: Readonly<Record<string, string>> | undefined
              readonly limits?: Readonly<Record<string, string>> | undefined
          }
        | null
        | undefined
    readonly security?: RuntimeDeploymentSecurity | null | undefined
    readonly labels?: Readonly<Record<string, string>> | null | undefined
    readonly service?: RuntimeServiceSpec | false | null | undefined
    readonly placementJob?: RuntimePlacementJobSpec | false | null | undefined
    readonly networkPolicy?: RuntimeNetworkPolicySpec | false | null | undefined
    readonly podDisruptionBudget?:
        RuntimePodDisruptionBudgetSpec | true | false | null | undefined
}

function requireNonEmpty(value: string, field: string): string {
    const trimmed = value.trim()
    if (trimmed === '') {
        throw provisioningRefused('invalid_config', `${field} is required`)
    }
    return trimmed
}

function validateImage(value: string): string {
    const image = requireNonEmpty(value, 'image')
    if (/\s/.test(image)) {
        throw provisioningRefused(
            'invalid_config',
            `image '${value}' must not contain whitespace`
        )
    }
    return image
}

function validateReplicas(value: number): number {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
        throw provisioningRefused(
            'invalid_config',
            `replicas=${String(value)} must be a non-negative integer`
        )
    }
    return value
}

function positiveInt(
    value: number | undefined,
    fallback: number,
    field: string
): number {
    if (value === undefined) return fallback
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
        throw provisioningRefused(
            'invalid_config',
            `${field} must be a positive integer (got ${String(value)})`
        )
    }
    return value
}

function validateContainerPorts(
    ports: readonly RuntimeContainerPort[] | null | undefined
): Record<string, unknown>[] {
    return (ports ?? []).map((port, index) => {
        if (
            !Number.isInteger(port.containerPort) ||
            port.containerPort < 1 ||
            port.containerPort > 65535
        ) {
            throw provisioningRefused(
                'invalid_config',
                `ports[${String(index)}].containerPort must be between 1 and 65535`
            )
        }
        if (port.name !== undefined && port.name !== null) {
            assertDnsLabel(port.name, `ports[${String(index)}].name`)
        }
        const protocol = port.protocol ?? 'TCP'
        if (protocol !== 'TCP' && protocol !== 'UDP' && protocol !== 'SCTP') {
            throw provisioningRefused(
                'invalid_config',
                `ports[${String(index)}].protocol must be TCP, UDP or SCTP`
            )
        }
        return {
            ...(port.name === undefined || port.name === null
                ? {}
                : { name: port.name }),
            containerPort: port.containerPort,
            protocol,
        }
    })
}

function buildProbe(spec: RuntimeProbeSpec): Record<string, unknown> {
    const base: Record<string, unknown> = {}
    if (spec.command !== undefined && spec.command.length > 0) {
        base.exec = { command: [...spec.command] }
    } else if (spec.path !== undefined && spec.path.trim() !== '') {
        if (spec.port === undefined) {
            throw provisioningRefused(
                'invalid_config',
                'Probe with an HTTP path requires port'
            )
        }
        base.httpGet = {
            path: spec.path.startsWith('/') ? spec.path : `/${spec.path}`,
            port: spec.port,
            scheme: spec.scheme ?? 'HTTP',
            ...(spec.host === undefined ? {} : { host: spec.host }),
        }
    } else {
        if (spec.port === undefined) {
            throw provisioningRefused(
                'invalid_config',
                'Probe requires either command or port'
            )
        }
        base.tcpSocket = { port: spec.port }
    }
    for (const [key, value] of [
        ['initialDelaySeconds', spec.initialDelaySeconds],
        ['periodSeconds', spec.periodSeconds],
        ['timeoutSeconds', spec.timeoutSeconds],
        ['failureThreshold', spec.failureThreshold],
        ['successThreshold', spec.successThreshold],
    ] as const) {
        if (value !== undefined) {
            base[key] = positiveInt(value, value, `probe.${key}`)
        }
    }
    return base
}

function safeHardening(
    security: RuntimeDeploymentSecurity | null | undefined
): ReturnType<typeof kubernetesHardening> {
    try {
        const spec = buildWorkloadHardening({
            ...(security?.uid === undefined ? {} : { uid: security.uid }),
            ...(security?.gid === undefined ? {} : { gid: security.gid }),
        })
        return kubernetesHardening(spec)
    } catch (error) {
        throw provisioningRefused(
            'invalid_config',
            error instanceof Error ? error.message : String(error)
        )
    }
}

function hardenedContainer(
    spec: RuntimeDeploymentSpec,
    options: {
        readonly image?: string
        readonly command?: readonly string[] | null
        readonly args?: readonly string[] | null
        readonly env?: Readonly<Record<string, string>> | null
        readonly includePorts?: boolean
    } = {}
): {
    readonly container: Record<string, unknown>
    readonly podSecurityContext: Record<string, unknown>
    readonly tmpfsVolumes: readonly {
        readonly name: string
        readonly mountPath: string
    }[]
    readonly tmpfsVolumeSpecs: readonly Record<string, unknown>[]
} {
    const hardening = safeHardening(spec.security)
    const image = validateImage(options.image ?? spec.image)
    const command = options.command ?? spec.command ?? []
    const args = options.args ?? spec.args ?? []
    const env = options.env ?? spec.env ?? {}
    const envEntries = Object.entries(env)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, value]) => ({ name, value }))
    const ports =
        options.includePorts === false ? [] : validateContainerPorts(spec.ports)
    const requests = {
        ...hardening.resources.requests,
        ...(spec.resources?.requests ?? {}),
    }
    const limits = {
        ...hardening.resources.limits,
        ...(spec.resources?.limits ?? {}),
    }
    const container: Record<string, unknown> = {
        name: 'app',
        image,
        imagePullPolicy: 'IfNotPresent',
        ...(command.length === 0 ? {} : { command: [...command] }),
        ...(args.length === 0 ? {} : { args: [...args] }),
        ...(envEntries.length === 0 ? {} : { env: envEntries }),
        ...(ports.length === 0 ? {} : { ports }),
        ...(spec.probes?.liveness === undefined
            ? {}
            : { livenessProbe: buildProbe(spec.probes.liveness) }),
        ...(spec.probes?.readiness === undefined
            ? {}
            : { readinessProbe: buildProbe(spec.probes.readiness) }),
        ...(spec.probes?.startup === undefined
            ? {}
            : { startupProbe: buildProbe(spec.probes.startup) }),
        resources: { requests, limits },
        securityContext: hardening.containerSecurityContext,
        ...(hardening.tmpfsVolumes.length === 0
            ? {}
            : {
                  volumeMounts: hardening.tmpfsVolumes.map((volume) => ({
                      name: volume.name,
                      mountPath: volume.mountPath,
                  })),
              }),
    }
    return {
        container,
        podSecurityContext: hardening.podSecurityContext,
        tmpfsVolumes: hardening.tmpfsVolumes,
        tmpfsVolumeSpecs: hardening.tmpfsVolumeSpecs,
    }
}

function mergedLabels(
    custom: Readonly<Record<string, string>> | null | undefined,
    ownership: Readonly<Record<string, string>>
): Record<string, string> {
    const safeCustom = Object.fromEntries(
        Object.entries(custom ?? {}).filter(
            ([key, value]) =>
                typeof value === 'string' && !key.startsWith('deployer.')
        )
    )
    return { ...safeCustom, ...ownership }
}

export function buildKubernetesDeploymentManifest(input: {
    readonly scope: RuntimeDoorScope
    readonly namespace: string
    readonly name: string
    readonly spec: RuntimeDeploymentSpec
}): Record<string, unknown> {
    assertDnsLabel(input.name, 'metadata.name')
    assertNamespace(input.namespace)
    const replicas = validateReplicas(input.spec.replicas)
    const ownership = runtimeOwnershipLabels({
        scope: input.scope,
        resourceKind: 'deployment',
        resourceName: input.name,
    })
    const labels = mergedLabels(input.spec.labels, ownership)
    const selector = runtimeSelectorLabels(input.scope)
    const hardened = hardenedContainer(input.spec, { includePorts: true })
    return {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            replicas,
            revisionHistoryLimit: 3,
            selector: { matchLabels: selector },
            template: {
                metadata: { labels },
                spec: {
                    securityContext: hardened.podSecurityContext,
                    containers: [hardened.container],
                    ...(hardened.tmpfsVolumeSpecs.length === 0
                        ? {}
                        : { volumes: hardened.tmpfsVolumeSpecs }),
                },
            },
        },
    }
}

export function buildKubernetesServiceManifest(input: {
    readonly scope: RuntimeDoorScope
    readonly namespace: string
    readonly name: string
    readonly service: RuntimeServiceSpec
    readonly labels?: Readonly<Record<string, string>> | null | undefined
}): Record<string, unknown> {
    assertDnsLabel(input.name, 'metadata.name')
    assertNamespace(input.namespace)
    const type = input.service.type ?? 'ClusterIP'
    if (type !== 'ClusterIP' && type !== 'NodePort') {
        throw provisioningRefused(
            'invalid_config',
            `service.type must be ClusterIP or NodePort (got '${String(type)}')`
        )
    }
    const port = input.service.port ?? 80
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw provisioningRefused(
            'invalid_config',
            'service.port must be an integer between 1 and 65535'
        )
    }
    const targetPort = input.service.targetPort ?? port
    if (
        typeof targetPort === 'number' &&
        (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535)
    ) {
        throw provisioningRefused(
            'invalid_config',
            'service.targetPort must be an integer between 1 and 65535'
        )
    }
    if (
        input.service.nodePort !== undefined &&
        (!Number.isInteger(input.service.nodePort) ||
            input.service.nodePort < 30000 ||
            input.service.nodePort > 32767)
    ) {
        throw provisioningRefused(
            'invalid_config',
            'service.nodePort must be an integer between 30000 and 32767'
        )
    }
    if (type !== 'NodePort' && input.service.nodePort !== undefined) {
        throw provisioningRefused(
            'invalid_config',
            'service.nodePort requires service.type NodePort'
        )
    }
    const protocol = input.service.protocol ?? 'TCP'
    if (protocol !== 'TCP' && protocol !== 'UDP' && protocol !== 'SCTP') {
        throw provisioningRefused(
            'invalid_config',
            `service.protocol must be TCP, UDP or SCTP`
        )
    }
    const name = input.service.name ?? 'http'
    assertDnsLabel(name, 'service.name')
    const ownership = runtimeOwnershipLabels({
        scope: input.scope,
        resourceKind: 'service',
        resourceName: input.name,
    })
    return {
        apiVersion: 'v1',
        kind: 'Service',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels: mergedLabels(input.labels, ownership),
        },
        spec: {
            type,
            selector: runtimeSelectorLabels(input.scope),
            ports: [
                {
                    name,
                    protocol,
                    port,
                    targetPort,
                    ...(type === 'NodePort' &&
                    input.service.nodePort !== undefined
                        ? { nodePort: input.service.nodePort }
                        : {}),
                },
            ],
        },
    }
}

export function buildKubernetesPlacementJobManifest(input: {
    readonly scope: RuntimeDoorScope
    readonly namespace: string
    readonly name: string
    readonly spec: RuntimeDeploymentSpec
    readonly job: RuntimePlacementJobSpec
}): Record<string, unknown> {
    assertDnsLabel(input.name, 'metadata.name')
    assertNamespace(input.namespace)
    const ownership = runtimeOwnershipLabels({
        scope: input.scope,
        resourceKind: 'job',
        resourceName: input.name,
    })
    const labels = mergedLabels(input.spec.labels, ownership)
    const hardened = hardenedContainer(input.spec, {
        ...(input.job.image === undefined ? {} : { image: input.job.image }),
        ...(input.job.command === undefined
            ? {}
            : { command: input.job.command }),
        ...(input.job.args === undefined ? {} : { args: input.job.args }),
        ...(input.job.env === undefined ? {} : { env: input.job.env }),
        includePorts: false,
    })
    const backoffLimit =
        input.job.backoffLimit === undefined ? 0 : input.job.backoffLimit
    if (
        !Number.isInteger(backoffLimit) ||
        backoffLimit < 0 ||
        backoffLimit > 100
    ) {
        throw provisioningRefused(
            'invalid_config',
            'placementJob.backoffLimit must be an integer between 0 and 100'
        )
    }
    const activeDeadlineSeconds = positiveInt(
        input.job.activeDeadlineSeconds,
        600,
        'placementJob.activeDeadlineSeconds'
    )
    const ttlSecondsAfterFinished = Math.min(
        86_400,
        positiveInt(
            input.job.ttlSecondsAfterFinished,
            3600,
            'placementJob.ttlSecondsAfterFinished'
        )
    )
    return {
        apiVersion: 'batch/v1',
        kind: 'Job',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            backoffLimit,
            activeDeadlineSeconds,
            ttlSecondsAfterFinished,
            template: {
                metadata: { labels },
                spec: {
                    restartPolicy: 'Never',
                    securityContext: hardened.podSecurityContext,
                    containers: [hardened.container],
                    ...(hardened.tmpfsVolumeSpecs.length === 0
                        ? {}
                        : { volumes: hardened.tmpfsVolumeSpecs }),
                },
            },
        },
    }
}

export type PlannedRuntimeResource = {
    readonly resourceKind: Exclude<
        RuntimeDoorResourceKind,
        'daemonset' | 'config_map' | 'nomad_job' | 'host_volume'
    >
    readonly resourceName: string
    readonly manifest: Record<string, unknown>
    readonly specHash: string
}

export function planKubernetesRuntimeDeployment(input: {
    readonly scope: RuntimeDoorScope
    readonly namespace: string
    readonly spec: RuntimeDeploymentSpec
    /** When false, plan only deployment-owned policy resources (NetworkPolicy + PDB). */
    readonly includeWorkload?: boolean | undefined
    /** Pod selector override for policy resources matching another workload owner (runner). */
    readonly selectorLabels?: Readonly<Record<string, string>> | undefined
}): PlannedRuntimeResource[] {
    const { scope, namespace, spec } = input
    const includeWorkload = input.includeWorkload !== false
    const selector = input.selectorLabels ?? runtimeSelectorLabels(scope)
    assertNamespace(namespace)
    const plan: PlannedRuntimeResource[] = []
    if (includeWorkload) {
        const deploymentName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'deployment',
        })
        const deployment = buildKubernetesDeploymentManifest({
            scope,
            namespace,
            name: deploymentName,
            spec,
        })
        plan.push({
            resourceKind: 'deployment',
            resourceName: deploymentName,
            manifest: deployment,
            specHash: specHashOf(deployment),
        })
        const serviceSpec = spec.service
        if (serviceSpec !== false && serviceSpec !== null) {
            const serviceName = deriveRuntimeResourceName({
                scope,
                provider: 'kubernetes',
                resourceKind: 'service',
            })
            const defaultPort =
                serviceSpec?.port ?? spec.ports?.[0]?.containerPort ?? 80
            const service = buildKubernetesServiceManifest({
                scope,
                namespace,
                name: serviceName,
                labels: spec.labels,
                service: {
                    ...(serviceSpec ?? {}),
                    port: defaultPort,
                    ...(serviceSpec?.targetPort === undefined
                        ? {
                              targetPort:
                                  spec.ports?.[0]?.containerPort ?? defaultPort,
                          }
                        : {}),
                },
            })
            plan.push({
                resourceKind: 'service',
                resourceName: serviceName,
                manifest: service,
                specHash: specHashOf(service),
            })
        }
    }
    const pdbEnabled =
        spec.podDisruptionBudget !== false &&
        spec.podDisruptionBudget !== null &&
        (spec.podDisruptionBudget === true ||
            spec.podDisruptionBudget !== undefined ||
            spec.replicas > 1)
    if (pdbEnabled) {
        const pdbName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'pod_disruption_budget',
        })
        const pdbOverrides =
            typeof spec.podDisruptionBudget === 'object' &&
            spec.podDisruptionBudget !== null
                ? spec.podDisruptionBudget
                : {}
        const pdb = buildRuntimePodDisruptionBudget({
            name: pdbName,
            namespace,
            labels: runtimeOwnershipLabels({
                scope,
                resourceKind: 'pod_disruption_budget',
                resourceName: pdbName,
            }),
            selector,
            replicas: spec.replicas,
            ...(pdbOverrides.minAvailable === undefined
                ? {}
                : { minAvailable: pdbOverrides.minAvailable }),
            ...(pdbOverrides.maxUnavailable === undefined
                ? {}
                : { maxUnavailable: pdbOverrides.maxUnavailable }),
        })
        plan.push({
            resourceKind: 'pod_disruption_budget',
            resourceName: pdbName,
            manifest: pdb,
            specHash: specHashOf(pdb),
        })
    }
    const networkPolicyEnabled =
        spec.networkPolicy !== false &&
        spec.networkPolicy !== null &&
        spec.networkPolicy?.enabled !== false
    if (networkPolicyEnabled) {
        const policy = spec.networkPolicy ?? {}
        const netName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'network_policy',
        })
        const ingressPorts =
            policy.ingressPorts ??
            (spec.ports ?? []).map((port) => ({
                protocol: port.protocol ?? 'TCP',
                port: port.containerPort,
            }))
        const networkPolicy = buildRuntimeNetworkPolicy({
            name: netName,
            namespace,
            labels: runtimeOwnershipLabels({
                scope,
                resourceKind: 'network_policy',
                resourceName: netName,
            }),
            selector,
            ingressPorts,
            peers: policy.peers ?? [],
            egress: policy.egress ?? { mode: 'platform' },
            projectId: scope.projectId,
        })
        plan.push({
            resourceKind: 'network_policy',
            resourceName: netName,
            manifest: networkPolicy,
            specHash: specHashOf(networkPolicy),
        })
    }
    if (
        includeWorkload &&
        spec.placementJob !== false &&
        spec.placementJob !== null &&
        spec.placementJob !== undefined
    ) {
        const jobName = deriveRuntimeResourceName({
            scope,
            provider: 'kubernetes',
            resourceKind: 'job',
        })
        const job = buildKubernetesPlacementJobManifest({
            scope,
            namespace,
            name: jobName,
            spec,
            job: spec.placementJob,
        })
        plan.push({
            resourceKind: 'job',
            resourceName: jobName,
            manifest: job,
            specHash: specHashOf(job),
        })
    }
    return plan
}

// ─── Nomad job builder ───────────────────────────────────────────────────────

export type NomadResourceRequirements = {
    readonly cpuShares?: number | undefined
    readonly memoryLimitBytes?: number | undefined
    readonly cpuReservationShares?: number | undefined
    readonly memoryReservationBytes?: number | undefined
}

export type NomadConstraint = {
    readonly LTarget?: string | undefined
    readonly RTarget?: string | undefined
    readonly Operand?: string | undefined
}

export type NomadServiceCheck = {
    readonly name?: string | undefined
    readonly path?: string | undefined
    readonly port?: number | undefined
    readonly scheme?: 'http' | 'https' | undefined
    readonly intervalSeconds?: number | undefined
    readonly timeoutSeconds?: number | undefined
    readonly retries?: number | undefined
    readonly command?: string | null | undefined
}

export type NomadRuntimeTask = {
    readonly name: string
    readonly image: string
    readonly command?: readonly string[] | null | undefined
    readonly args?: readonly string[] | undefined
    readonly env?: Readonly<Record<string, string>> | undefined
    readonly resources?: NomadResourceRequirements | undefined
    readonly constraints?: readonly NomadConstraint[] | undefined
    readonly hardening?:
        | {
              readonly uid?: number | undefined
              readonly gid?: number | undefined
          }
        | null
        | undefined
}

export type NomadRuntimeService = {
    readonly name: string
    readonly portLabel?: string | undefined
    readonly port?: number | undefined
    readonly checks?: readonly NomadServiceCheck[] | undefined
    readonly tags?: readonly string[] | undefined
}

export type NomadRuntimeGroup = {
    readonly name: string
    readonly count: number
    readonly tasks: readonly NomadRuntimeTask[]
    readonly services?: readonly NomadRuntimeService[] | undefined
    readonly constraints?: readonly NomadConstraint[] | undefined
    readonly network?:
        | {
              readonly mode?: 'bridge' | 'host' | undefined
              readonly ports?:
                  | readonly {
                        readonly label: string
                        readonly to?: number | undefined
                    }[]
                  | undefined
          }
        | undefined
}

export type NomadRuntimeJobInput = {
    readonly jobName: string
    readonly namespace?: string | null | undefined
    readonly datacenter?: string | undefined
    readonly datacenters?: readonly string[] | undefined
    readonly jobType?: 'service' | 'batch' | undefined
    readonly scope?: RuntimeDoorScope | null | undefined
    readonly labels?: Readonly<Record<string, string>> | null | undefined
    readonly groups?: readonly NomadRuntimeGroup[] | undefined
    readonly deployment?: RuntimeDeploymentSpec | null | undefined
    readonly constraints?: readonly NomadConstraint[] | undefined
}

export type NomadRuntimeJob = {
    readonly job: Record<string, unknown>
    readonly jobId: string
    readonly specHash: string
}

function nomadConstraintsOf(
    constraints: readonly NomadConstraint[] | undefined
): Record<string, unknown>[] {
    return (constraints ?? []).map((constraint) => ({
        ...(constraint.LTarget === undefined
            ? {}
            : { LTarget: constraint.LTarget }),
        ...(constraint.RTarget === undefined
            ? {}
            : { RTarget: constraint.RTarget }),
        ...(constraint.Operand === undefined
            ? {}
            : { Operand: constraint.Operand }),
    }))
}

function nomadResourcesOf(
    resources: NomadResourceRequirements | undefined,
    fallback?: NomadResourceRequirements
): Record<string, unknown> {
    const source = {
        cpuShares: resources?.cpuShares ?? fallback?.cpuShares,
        memoryLimitBytes:
            resources?.memoryLimitBytes ?? fallback?.memoryLimitBytes,
        cpuReservationShares:
            resources?.cpuReservationShares ?? fallback?.cpuReservationShares,
        memoryReservationBytes:
            resources?.memoryReservationBytes ??
            fallback?.memoryReservationBytes,
    }
    return {
        ...(source.cpuShares === undefined || source.cpuShares <= 0
            ? {}
            : { CPU: Math.max(20, Math.round(source.cpuShares * 1_000)) }),
        ...(source.memoryLimitBytes === undefined ||
        source.memoryLimitBytes <= 0
            ? {}
            : {
                  MemoryMB: Math.max(
                      1,
                      Math.round(source.memoryLimitBytes / 1_048_576)
                  ),
              }),
    }
}

function nomadServicesOf(
    services: readonly NomadRuntimeService[] | undefined,
    tags: readonly string[],
    meta: Readonly<Record<string, string>>
): Record<string, unknown>[] {
    return (services ?? []).map((service) => {
        const portLabel = service.portLabel ?? 'http'
        const checks = (service.checks ?? []).map((check) => {
            const command = check.command?.trim() ?? ''
            const path = check.path?.trim() ?? ''
            return {
                Name: check.name ?? 'health',
                ...(command !== ''
                    ? {
                          Type: 'script',
                          Command: '/bin/sh',
                          Args: ['-c', command],
                      }
                    : {
                          Type: 'http',
                          Path: path.startsWith('/') ? path : `/${path}`,
                          Protocol: check.scheme ?? 'http',
                      }),
                PortLabel: portLabel,
                Interval: Math.max(
                    1,
                    Math.round((check.intervalSeconds ?? 10) * 1_000_000_000)
                ),
                Timeout: Math.max(
                    1,
                    Math.round((check.timeoutSeconds ?? 2) * 1_000_000_000)
                ),
                ...(check.retries === undefined
                    ? {}
                    : {
                          CheckRestart: {
                              Limit: Math.max(0, Math.trunc(check.retries)),
                          },
                      }),
            }
        })
        return {
            Name: service.name,
            Provider: 'nomad',
            PortLabel: portLabel,
            Tags: [...(service.tags ?? []), ...tags],
            Meta: { ...meta },
            ...(checks.length === 0 ? {} : { Checks: checks }),
        }
    })
}

function derivedNomadGroup(
    deployment: RuntimeDeploymentSpec
): NomadRuntimeGroup {
    const image = validateImage(deployment.image)
    const replicas = validateReplicas(deployment.replicas)
    const servicePort =
        typeof deployment.service === 'object' && deployment.service !== null
            ? deployment.service.port
            : undefined
    const port = deployment.ports?.[0]?.containerPort ?? servicePort ?? 80
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw provisioningRefused(
            'invalid_config',
            'Nomad deployment port must be an integer between 1 and 65535'
        )
    }
    const command = deployment.command ?? null
    const checks: NomadServiceCheck[] = []
    const readiness = deployment.probes?.readiness
    if (readiness !== undefined) {
        if (readiness.command !== undefined && readiness.command.length > 0) {
            checks.push({
                command: readiness.command.join(' '),
                name: 'readiness',
            })
        } else if (readiness.path !== undefined) {
            checks.push({
                name: 'readiness',
                path: readiness.path,
                port,
                scheme: readiness.scheme === 'HTTPS' ? 'https' : 'http',
                intervalSeconds: readiness.periodSeconds,
                timeoutSeconds: readiness.timeoutSeconds,
                retries: readiness.failureThreshold,
            })
        }
    }
    return {
        name: 'app',
        count: replicas,
        network: {
            mode: 'bridge',
            ports: [{ label: 'http', to: port }],
        },
        services: [
            {
                name: 'app',
                portLabel: 'http',
                port,
                checks,
            },
        ],
        tasks: [
            {
                name: 'app',
                image,
                command,
                args: deployment.args ?? undefined,
                env: deployment.env ?? undefined,
                hardening: deployment.security ?? undefined,
            },
        ],
    }
}

/**
 * Pure Nomad runtime job builder. Accepts explicit groups/tasks/services/
 * constraints or derives one hardened service group from deployment options.
 * Ownership meta is server-derived and overrides any caller label.
 */
export function buildNomadRuntimeJob(
    input: NomadRuntimeJobInput
): NomadRuntimeJob {
    const jobName = input.jobName.trim()
    assertNomadName(jobName, 'jobName')
    const namespace = input.namespace?.trim() ?? ''
    if (namespace !== '') assertNomadName(namespace, 'namespace')
    const datacenters = (input.datacenters ?? [])
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
    const datacenter = input.datacenter?.trim() ?? ''
    if (datacenter !== '') assertNomadName(datacenter, 'datacenter')
    const effectiveDatacenters =
        datacenters.length > 0
            ? datacenters
            : datacenter !== ''
              ? [datacenter]
              : []
    if (effectiveDatacenters.length === 0) {
        throw provisioningRefused(
            'invalid_config',
            'Nomad job requires at least one datacenter'
        )
    }
    const scope = input.scope ?? null
    const resourceKind: RuntimeDoorResourceKind = 'nomad_job'
    const ownership =
        scope === null
            ? {}
            : runtimeOwnershipLabels({
                  scope,
                  resourceKind,
                  resourceName: jobName,
              })
    const meta = mergedLabels(input.labels, ownership)
    const tags = Object.entries(meta).map(([key, value]) => `${key}=${value}`)
    const rawGroups =
        input.groups !== undefined && input.groups !== null
            ? input.groups
            : input.deployment !== undefined && input.deployment !== null
              ? [derivedNomadGroup(input.deployment)]
              : []
    if (rawGroups.length === 0) {
        throw provisioningRefused(
            'invalid_config',
            'Nomad runtime job requires at least one task group'
        )
    }
    const taskGroups = rawGroups.map((group) => {
        if (group.name.trim() === '') {
            throw provisioningRefused(
                'name_invalid',
                'Nomad task group name is required'
            )
        }
        assertNomadName(group.name, 'group.name')
        if (
            !Number.isFinite(group.count) ||
            !Number.isInteger(group.count) ||
            group.count < 0
        ) {
            throw provisioningRefused(
                'invalid_config',
                `Nomad group '${group.name}' count must be a non-negative integer`
            )
        }
        if (group.tasks.length === 0) {
            throw provisioningRefused(
                'invalid_config',
                `Nomad group '${group.name}' requires at least one task`
            )
        }
        const tasks = group.tasks.map((task) => {
            if (task.name.trim() === '') {
                throw provisioningRefused(
                    'name_invalid',
                    'Nomad task name is required'
                )
            }
            assertNomadName(task.name, 'task.name')
            const image = validateImage(task.image)
            const command = task.command ?? []
            const tryHardening = (() => {
                try {
                    return buildWorkloadHardening({
                        tmpfs: false,
                        ...(task.hardening?.uid === undefined
                            ? {}
                            : { uid: task.hardening.uid }),
                        ...(task.hardening?.gid === undefined
                            ? {}
                            : { gid: task.hardening.gid }),
                    })
                } catch (error) {
                    throw provisioningRefused(
                        'invalid_config',
                        error instanceof Error ? error.message : String(error)
                    )
                }
            })()
            const hardening = nomadHardeningFields(tryHardening)
            return {
                Name: task.name,
                Driver: 'docker',
                Config: {
                    ...hardening.dockerConfig,
                    image,
                    force_pull: true,
                    ...(command.length === 0
                        ? {}
                        : {
                              command: command[0],
                              args: [...command.slice(1), ...(task.args ?? [])],
                          }),
                    ...(command.length === 0 && (task.args?.length ?? 0) > 0
                        ? { args: [...(task.args ?? [])] }
                        : {}),
                },
                LogConfig: hardening.logConfig,
                ...(task.env === undefined || Object.keys(task.env).length === 0
                    ? {}
                    : {
                          Env: Object.fromEntries(
                              Object.entries(task.env).sort(([a], [b]) =>
                                  a.localeCompare(b)
                              )
                          ),
                      }),
                Resources: nomadResourcesOf(task.resources, {
                    cpuShares: tryHardening.nanoCpus / 1_000_000_000,
                    memoryLimitBytes: tryHardening.memoryLimitBytes,
                }),
                ...(task.constraints === undefined ||
                task.constraints.length === 0
                    ? {}
                    : {
                          Constraints: nomadConstraintsOf(task.constraints),
                      }),
            }
        })
        const network = group.network ?? {
            mode: 'bridge' as const,
            ports: [{ label: 'http' }],
        }
        const dynamicPorts = (network.ports ?? [{ label: 'http' }]).filter(
            (port) => port.label.trim() !== ''
        )
        return {
            Name: group.name,
            Count: group.count,
            Meta: { ...meta },
            ...(group.constraints === undefined ||
            group.constraints.length === 0
                ? {}
                : { Constraints: nomadConstraintsOf(group.constraints) }),
            Networks: [
                {
                    Mode: network.mode ?? 'bridge',
                    DynamicPorts: dynamicPorts.map((port) => ({
                        Label: port.label,
                        ...(port.to === undefined ? {} : { To: port.to }),
                    })),
                },
            ],
            ...(group.services === undefined || group.services.length === 0
                ? {}
                : {
                      Services: nomadServicesOf(group.services, tags, meta),
                  }),
            Tasks: tasks,
        }
    })
    const job: Record<string, unknown> = {
        ID: jobName,
        Name: jobName,
        ...(namespace === '' ? {} : { Namespace: namespace }),
        Datacenters: effectiveDatacenters,
        Type: input.jobType ?? 'service',
        Priority: 50,
        Meta: meta,
        ...(input.constraints === undefined || input.constraints.length === 0
            ? {}
            : { Constraints: nomadConstraintsOf(input.constraints) }),
        TaskGroups: taskGroups,
    }
    return { job, jobId: jobName, specHash: specHashOf(job) }
}

export function planNomadRuntimeDeployment(input: {
    readonly scope: RuntimeDoorScope
    readonly namespace: string
    readonly datacenter: string
    readonly spec: RuntimeDeploymentSpec
    readonly constraints?: readonly NomadConstraint[] | undefined
}): {
    readonly resourceKind: 'nomad_job'
    readonly resourceName: string
    readonly manifest: Record<string, unknown>
    readonly specHash: string
} {
    if (input.namespace.trim() === '') {
        throw provisioningRefused(
            'namespace_invalid',
            'Nomad runtime deployment requires a resolved namespace'
        )
    }
    assertNomadName(input.namespace.trim(), 'namespace')
    const resourceName = deriveRuntimeResourceName({
        scope: input.scope,
        provider: 'nomad',
        resourceKind: 'nomad_job',
    })
    const built = buildNomadRuntimeJob({
        jobName: resourceName,
        namespace: input.namespace.trim(),
        datacenter: input.datacenter.trim(),
        scope: input.scope,
        deployment: input.spec,
        ...(input.constraints === undefined
            ? {}
            : { constraints: input.constraints }),
    })
    return {
        resourceKind: 'nomad_job',
        resourceName,
        manifest: built.job,
        specHash: built.specHash,
    }
}

// ─── Status parsing / reconciliation ─────────────────────────────────────────

function parseConditions(status: Record<string, unknown> | null): readonly {
    readonly type: string | null
    readonly status: string | null
    readonly reason: string | null
    readonly message: string | null
}[] {
    const raw = status?.conditions
    if (!Array.isArray(raw)) return []
    return raw
        .map((entry) => asRecord(entry))
        .filter((entry): entry is Record<string, unknown> => entry !== null)
        .map((entry) => ({
            type: stringField(entry, 'type'),
            status: stringField(entry, 'status'),
            reason: stringField(entry, 'reason'),
            message: stringField(entry, 'message'),
        }))
}

function failureCondition(
    conditions: readonly {
        readonly type: string | null
        readonly status: string | null
        readonly reason: string | null
        readonly message: string | null
    }[]
): string | null {
    for (const condition of conditions) {
        if (condition.type === 'Failed' && condition.status === 'True') {
            return (
                condition.message ??
                condition.reason ??
                'Kubernetes resource failed'
            )
        }
        if (
            condition.type === 'Progressing' &&
            condition.status === 'False' &&
            condition.reason === 'ProgressDeadlineExceeded'
        ) {
            return condition.message ?? condition.reason
        }
        if (
            condition.type === 'ReplicaFailure' &&
            condition.status === 'True'
        ) {
            return condition.message ?? condition.reason ?? 'Replica failure'
        }
        if (
            condition.type === 'Available' &&
            condition.status === 'False' &&
            condition.reason === 'MinimumReplicasUnavailable'
        ) {
            // Not fatal by itself; reported as non-active provisioned state.
        }
    }
    return null
}

/**
 * Parse a Kubernetes resource response into an honest mapping status. `active`
 * is only returned when the resource's own status confirms readiness (or the
 * object exists with a server-issued UID for status-less resources such as
 * Service/NetworkPolicy/ConfigMap).
 */
export function parseKubernetesResourceStatus(
    resourceKind: RuntimeDoorResourceKind,
    body: Record<string, unknown> | null
): RuntimeResourceObservation {
    if (body === null) {
        return {
            status: 'deleted',
            externalUid: null,
            externalGeneration: null,
            externalVersion: null,
            lastError: null,
            detail: { observed: false, status: 'deleted' },
        }
    }
    const metadata = asRecord(body.metadata)
    const uid = stringField(metadata, 'uid')
    const generationRaw = numberField(metadata, 'generation')
    const generation =
        generationRaw !== null && Number.isInteger(generationRaw)
            ? generationRaw
            : null
    const resourceVersion = stringField(metadata, 'resourceVersion')
    const name = stringField(metadata, 'name')
    const namespace = stringField(metadata, 'namespace')
    const statusRecord = asRecord(body.status)
    const specRecord = asRecord(body.spec)
    const conditions = parseConditions(statusRecord)
    const failed = failureCondition(conditions)
    const detailBase = {
        name,
        namespace,
        generation,
        resourceVersion,
        conditions,
    }
    if (failed !== null) {
        return {
            status: 'failed',
            externalUid: uid,
            externalGeneration: generation,
            externalVersion: resourceVersion,
            lastError: failed,
            detail: { ...detailBase, failed },
        }
    }
    if (uid === null) {
        return {
            status: 'unknown',
            externalUid: null,
            externalGeneration: generation,
            externalVersion: resourceVersion,
            lastError: 'Kubernetes response has no metadata.uid',
            detail: { ...detailBase, missingUid: true },
        }
    }
    if (resourceKind === 'deployment') {
        const desiredRaw = numberField(specRecord, 'replicas')
        const desired = desiredRaw === null ? 0 : desiredRaw
        const ready = numberField(statusRecord, 'readyReplicas') ?? 0
        const available = numberField(statusRecord, 'availableReplicas') ?? 0
        const updated = numberField(statusRecord, 'updatedReplicas') ?? 0
        const observedGeneration = numberField(
            statusRecord,
            'observedGeneration'
        )
        const observedOk =
            observedGeneration === null || generation === null
                ? statusRecord !== null
                : observedGeneration >= generation
        const availableCondition = conditions.find(
            (condition) => condition.type === 'Available'
        )
        const active =
            observedOk &&
            (desired === 0
                ? statusRecord !== null
                : (ready >= desired || available >= desired) &&
                  (availableCondition === undefined ||
                      availableCondition.status === 'True'))
        return {
            status: active ? 'active' : 'provisioned',
            externalUid: uid,
            externalGeneration: generation,
            externalVersion: resourceVersion,
            lastError: null,
            detail: {
                ...detailBase,
                desired,
                ready,
                available,
                updated,
                observedGeneration,
            },
        }
    }
    if (resourceKind === 'job') {
        const succeeded = numberField(statusRecord, 'succeeded') ?? 0
        const activeCount = numberField(statusRecord, 'active') ?? 0
        const complete = conditions.some(
            (condition) =>
                condition.type === 'Complete' && condition.status === 'True'
        )
        const failedCondition = conditions.find(
            (condition) =>
                condition.type === 'Failed' && condition.status === 'True'
        )
        if (failedCondition !== undefined) {
            return {
                status: 'failed',
                externalUid: uid,
                externalGeneration: generation,
                externalVersion: resourceVersion,
                lastError:
                    failedCondition.message ??
                    failedCondition.reason ??
                    'Job failed',
                detail: { ...detailBase, succeeded, active: activeCount },
            }
        }
        const active = succeeded > 0 || complete || activeCount > 0
        return {
            status: active ? 'active' : 'provisioned',
            externalUid: uid,
            externalGeneration: generation,
            externalVersion: resourceVersion,
            lastError: null,
            detail: { ...detailBase, succeeded, active: activeCount, complete },
        }
    }
    if (resourceKind === 'daemonset') {
        const desired = numberField(statusRecord, 'desiredNumberScheduled') ?? 0
        const ready = numberField(statusRecord, 'numberReady') ?? 0
        const available = numberField(statusRecord, 'numberAvailable') ?? 0
        const observedGeneration = numberField(
            statusRecord,
            'observedGeneration'
        )
        const observedOk =
            observedGeneration !== null &&
            generation !== null &&
            observedGeneration >= generation
        const active =
            observedOk &&
            desired > 0 &&
            (ready >= desired || available >= desired)
        return {
            status: active ? 'active' : 'provisioned',
            externalUid: uid,
            externalGeneration: generation,
            externalVersion: resourceVersion,
            lastError: null,
            detail: {
                ...detailBase,
                desired,
                ready,
                available,
                observedGeneration,
            },
        }
    }
    if (resourceKind === 'pod_disruption_budget') {
        const observedGeneration = numberField(
            statusRecord,
            'observedGeneration'
        )
        const disruptionsAllowed =
            numberField(statusRecord, 'disruptionsAllowed') ?? null
        const active =
            observedGeneration !== null &&
            generation !== null &&
            observedGeneration >= generation
        return {
            status: active ? 'active' : 'provisioned',
            externalUid: uid,
            externalGeneration: generation,
            externalVersion: resourceVersion,
            lastError: null,
            detail: { ...detailBase, observedGeneration, disruptionsAllowed },
        }
    }
    // Service, NetworkPolicy, ConfigMap (and other status-less kinds): a
    // server-issued UID confirms the object exists in the cluster.
    return {
        status: 'active',
        externalUid: uid,
        externalGeneration: generation,
        externalVersion: resourceVersion,
        lastError: null,
        detail: detailBase,
    }
}

export function parseNomadRuntimeStatus(input: {
    readonly job: Record<string, unknown> | null
    readonly allocations: readonly Record<string, unknown>[]
    readonly deployment: Record<string, unknown> | null
}): RuntimeResourceObservation {
    if (input.job === null) {
        return {
            status: 'deleted',
            externalUid: null,
            externalGeneration: null,
            externalVersion: null,
            lastError: null,
            detail: { observed: false, status: 'deleted' },
        }
    }
    const jobId = stringField(input.job, 'ID') ?? stringField(input.job, 'Name')
    const jobStatus = stringField(input.job, 'Status')
    const stopRequested = input.job.Stop === true
    const modifyIndex =
        numberField(input.job, 'JobModifyIndex') ??
        numberField(input.job, 'ModifyIndex')
    const version = numberField(input.job, 'Version')
    const generation =
        modifyIndex !== null && Number.isInteger(modifyIndex)
            ? modifyIndex
            : version !== null && Number.isInteger(version)
              ? version
              : null
    const versionString =
        modifyIndex !== null
            ? String(modifyIndex)
            : version !== null
              ? String(version)
              : null
    const allocations = input.allocations.map((allocation) => {
        const taskStates = asRecord(allocation.TaskStates)
        const firstTask =
            taskStates === null ? null : asRecord(Object.values(taskStates)[0])
        const events = Array.isArray(firstTask?.Events) ? firstTask.Events : []
        const lastEvent = asRecord(events[events.length - 1])
        return {
            id: stringField(allocation, 'ID'),
            clientStatus: stringField(allocation, 'ClientStatus'),
            desiredStatus: stringField(allocation, 'DesiredStatus'),
            error: stringField(lastEvent, 'DisplayMessage'),
        }
    })
    const runningAllocations = allocations.filter(
        (allocation) => allocation.clientStatus === 'running'
    ).length
    const failedAllocations = allocations.filter(
        (allocation) =>
            allocation.clientStatus === 'failed' ||
            allocation.clientStatus === 'lost'
    ).length
    const deploymentStatus = stringField(input.deployment, 'Status')
    const deploymentDescription = stringField(
        input.deployment,
        'StatusDescription'
    )
    const latestAllocationError =
        allocations.find((allocation) => allocation.error !== null)?.error ??
        null
    const detail = {
        jobId,
        jobStatus,
        stop: stopRequested,
        modifyIndex,
        version,
        runningAllocations,
        failedAllocations,
        allocationCount: allocations.length,
        deploymentStatus,
        deploymentDescription,
    }
    if (stopRequested) {
        return {
            status: 'deleted',
            externalUid: jobId,
            externalGeneration: generation,
            externalVersion: versionString,
            lastError: null,
            detail,
        }
    }
    if (deploymentStatus === 'failed') {
        return {
            status: 'failed',
            externalUid: jobId,
            externalGeneration: generation,
            externalVersion: versionString,
            lastError: deploymentDescription ?? 'Nomad deployment failed',
            detail,
        }
    }
    if (jobStatus === 'dead') {
        return {
            status: 'failed',
            externalUid: jobId,
            externalGeneration: generation,
            externalVersion: versionString,
            lastError:
                latestAllocationError ??
                deploymentDescription ??
                'Nomad job status is dead',
            detail,
        }
    }
    if (runningAllocations === 0 && failedAllocations > 0) {
        return {
            status: 'failed',
            externalUid: jobId,
            externalGeneration: generation,
            externalVersion: versionString,
            lastError:
                latestAllocationError ??
                'Nomad allocations failed or were lost',
            detail,
        }
    }
    const active =
        runningAllocations > 0 ||
        (jobStatus === 'running' && deploymentStatus === 'successful')
    return {
        status: active ? 'active' : 'provisioned',
        externalUid: jobId,
        externalGeneration: generation,
        externalVersion: versionString,
        lastError: null,
        detail,
    }
}

export function nomadJobMeta(
    job: Record<string, unknown> | null
): Record<string, string> | null {
    if (job === null) return null
    const meta = asRecord(job.Meta)
    if (meta === null) return {}
    const output: Record<string, string> = {}
    for (const [key, value] of Object.entries(meta)) {
        if (typeof value === 'string') output[key] = value
    }
    return output
}

/** Decorate the existing Kubernetes runtime door manifests with ownership labels. */
export function decorateRuntimeDoorManifests(input: {
    readonly daemonSet: Record<string, unknown>
    readonly configMap: Record<string, unknown>
}): {
    readonly daemonSet: Record<string, unknown>
    readonly configMap: Record<string, unknown>
} {
    const daemonSet = structuredClone(input.daemonSet)
    const configMap = structuredClone(input.configMap)
    const daemonSetName =
        stringField(asRecord(daemonSet.metadata), 'name') ??
        'deployer-runtime-door'
    const configMapName =
        stringField(asRecord(configMap.metadata), 'name') ??
        'deployer-runtime-door'
    const daemonLabels = runtimeDoorOwnershipLabels('daemonset', daemonSetName)
    const configLabels = runtimeDoorOwnershipLabels('configmap', configMapName)
    const configMeta = asRecord(configMap.metadata) ?? {}
    configMap.metadata = {
        ...configMeta,
        labels: {
            ...(asRecord(configMeta.labels) ?? {}),
            ...configLabels,
        },
    }
    const daemonMeta = asRecord(daemonSet.metadata) ?? {}
    const spec = asRecord(daemonSet.spec) ?? {}
    const selector = asRecord(spec.selector) ?? {}
    const template = asRecord(spec.template) ?? {}
    const templateMeta = asRecord(template.metadata) ?? {}
    const templateSpec = asRecord(template.spec) ?? {}
    daemonSet.metadata = {
        ...daemonMeta,
        labels: {
            ...(asRecord(daemonMeta.labels) ?? {}),
            ...daemonLabels,
        },
    }
    daemonSet.spec = {
        ...spec,
        selector: {
            ...selector,
            matchLabels: {
                ...(asRecord(selector.matchLabels) ?? {}),
                ...daemonLabels,
            },
        },
        template: {
            ...template,
            metadata: {
                ...templateMeta,
                labels: {
                    ...(asRecord(templateMeta.labels) ?? {}),
                    ...daemonLabels,
                },
            },
            spec: templateSpec,
        },
    }
    return { daemonSet, configMap }
}

export function nomadHostVolumeRefusal(input: {
    readonly namespace: string
    readonly resourceName?: string
}): {
    readonly resourceKind: 'host_volume'
    readonly resourceName: string
    readonly namespace: string
    readonly specHash: string
    readonly refusalCode: 'nomad_host_volume_unavailable'
    readonly dependency: 'NOMAD_RUNTIME_HOST_VOLUME'
    readonly manualPath: string
    readonly reason: string
} {
    const resourceName = input.resourceName ?? 'deployer-runtime'
    assertNomadName(resourceName, 'host volume name')
    const namespace = input.namespace.trim()
    if (namespace === '') {
        throw provisioningRefused(
            'namespace_invalid',
            'Nomad runtime door host volume requires a namespace'
        )
    }
    assertNomadName(namespace, 'namespace')
    return {
        resourceKind: 'host_volume',
        resourceName,
        namespace,
        specHash: specHashOf({
            provider: 'nomad',
            resourceKind: 'host_volume',
            resourceName,
            namespace,
        }),
        refusalCode: 'nomad_host_volume_unavailable',
        dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
        manualPath: NOMAD_RUNTIME_DOOR_MANUAL_PATH,
        reason: 'Nomad host volumes are registered in each client agent configuration (host_volume stanza); the Nomad HTTP API cannot provision or verify a host_volume named deployer-runtime, so this runtime door is refused rather than marked provisioned',
    }
}

export { KUBERNETES_MANUAL_PATH, NOMAD_MANUAL_PATH }
