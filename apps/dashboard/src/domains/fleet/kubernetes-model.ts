import type { Tone } from '@deployer/ui/dashboard'

/**
 * The Kubernetes cluster registry and runner options as a screen needs them.
 *
 * These are pure projections: the BFF composed read supplies the cluster views,
 * and the runner options arrive from the service's saved config. Nothing here
 * fetches, and unknown values stay visible instead of being collapsed to a
 * friendlier label the backend did not say.
 */

export const KUBERNETES_CLUSTER_STATUSES = [
    'pending',
    'ready',
    'unreachable',
    'disabled',
] as const
export type KubernetesClusterStatus =
    (typeof KUBERNETES_CLUSTER_STATUSES)[number]

export type KubernetesClusterSummary = {
    readonly id: string
    readonly name: string
    readonly apiUrl: string
    readonly namespace: string
    readonly authMode: string
    readonly hasToken: boolean
    readonly hasCaCert: boolean
    readonly routeBaseUrl: string | null
    readonly ingressClass: string | null
    readonly gatewayName: string | null
    readonly gatewayNamespace: string | null
    readonly storageClass: string | null
    readonly defaultCluster: boolean
    /** A status the screen does not recognise is still shown (see `clusterStatusView`). */
    readonly status: string | null
    readonly lastError: string | null
    readonly lastCheckedAt: string | null
}

export type KubernetesClusterDraft = {
    readonly id: string | null
    readonly name: string
    readonly apiUrl: string
    readonly namespace: string
    readonly authMode: 'token' | 'service-account'
    readonly token: string
    readonly caCert: string
    readonly routeBaseUrl: string
    readonly ingressClass: string
    readonly gatewayName: string
    readonly gatewayNamespace: string
    readonly storageClass: string
    readonly defaultCluster: boolean
}

export type KubernetesClusterDraftErrors = Partial<
    Record<keyof KubernetesClusterDraft, string>
>

export type KubernetesRunnerOptionsView = {
    readonly clusterId?: string | null
    readonly namespace?: string | null
    readonly deploymentName?: string | null
    readonly ingress?: {
        readonly host?: string | null
        readonly className?: string | null
    } | null
    readonly gateway?: {
        readonly name?: string | null
        readonly namespace?: string | null
    } | null
    readonly storageClass?: string | null
    readonly secretRefs?: readonly string[] | null
    readonly autoscaling?: {
        readonly minReplicas?: number | null
        readonly maxReplicas?: number | null
        readonly targetCpuUtilization?: number | null
    } | null
}

export type KubernetesRunnerDraft = {
    readonly clusterId: string
    readonly namespace: string
    readonly deploymentName: string
    readonly ingressHost: string
    readonly ingressClassName: string
    readonly gatewayName: string
    readonly gatewayNamespace: string
    readonly storageClass: string
    /** Comma/newline separated names; `secretRefList` parses them. */
    readonly secretRefs: string
    readonly minReplicas: string
    readonly maxReplicas: string
    readonly targetCpuUtilization: string
}

export type KubernetesRunnerDraftErrors = Partial<
    Record<keyof KubernetesRunnerDraft, string>
>

export type KubernetesStatusView = {
    /** Always the backend word, or `Unknown`; an unrecognised status stays visible. */
    readonly word: string
    readonly tone: Tone
    readonly known: boolean
}

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/
const HOSTNAME =
    /^(?=.{1,253}$)([a-z0-9]([-a-z0-9]*[a-z0-9])?\.)*[a-z0-9]([-a-z0-9]*[a-z0-9])?$/i

function trimmed(value: string | null | undefined): string {
    return (value ?? '').trim()
}

function numberField(value: string): number | null {
    const normalized = value.trim()
    if (normalized === '') return null
    const parsed = Number(normalized)
    return Number.isFinite(parsed) ? parsed : Number.NaN
}

function httpUrlError(value: string, label: string): string | null {
    try {
        const parsed = new URL(value)
        if (
            (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
            parsed.username !== '' ||
            parsed.password !== '' ||
            parsed.hostname === ''
        ) {
            return `${label} must be an absolute http/https URL without credentials`
        }
        return null
    } catch {
        return `${label} must be an absolute http/https URL without credentials`
    }
}

/** The saved cluster as a draft; secrets are write-only and start empty. */
export function clusterDraftFrom(
    cluster?: KubernetesClusterSummary | null
): KubernetesClusterDraft {
    return {
        id: cluster?.id ?? null,
        name: cluster?.name ?? '',
        apiUrl: cluster?.apiUrl ?? '',
        namespace: cluster?.namespace ?? 'default',
        authMode:
            cluster?.authMode === 'service-account'
                ? 'service-account'
                : 'token',
        token: '',
        caCert: '',
        routeBaseUrl: cluster?.routeBaseUrl ?? '',
        ingressClass: cluster?.ingressClass ?? '',
        gatewayName: cluster?.gatewayName ?? '',
        gatewayNamespace: cluster?.gatewayNamespace ?? '',
        storageClass: cluster?.storageClass ?? '',
        defaultCluster: cluster?.defaultCluster ?? false,
    }
}

/**
 * Validate one draft before it reaches the service.
 *
 * `existing` is the current list: it catches a duplicate name and a second
 * default, so the screen never asks the backend to replace a default the
 * operator did not mean to replace. A blank token on an edit means "keep the
 * stored token"; on create it is required for `token` auth.
 */
export function validateClusterDraft(
    draft: KubernetesClusterDraft,
    existing: readonly KubernetesClusterSummary[] = []
): KubernetesClusterDraftErrors {
    const errors: KubernetesClusterDraftErrors = {}
    const name = trimmed(draft.name)
    if (name === '') {
        errors.name = 'Enter a cluster name'
    } else if (name.length > 100) {
        errors.name = 'Use at most 100 characters'
    } else if (
        existing.some(
            (cluster) =>
                cluster.id !== draft.id &&
                cluster.name.trim().toLowerCase() === name.toLowerCase()
        )
    ) {
        errors.name = 'Another cluster already uses this name'
    }

    const apiUrl = trimmed(draft.apiUrl)
    if (apiUrl === '') {
        errors.apiUrl = 'Enter the cluster API URL'
    } else {
        const problem = httpUrlError(apiUrl, 'The API URL')
        if (problem !== null) errors.apiUrl = problem
    }

    const namespace = trimmed(draft.namespace)
    if (namespace === '') {
        errors.namespace = 'Enter a namespace'
    } else if (namespace.length > 63 || !DNS_LABEL.test(namespace)) {
        errors.namespace =
            'Use a DNS-1123 label: lowercase letters, digits and dashes'
    }

    if (draft.authMode === 'token' && draft.id === null) {
        if (trimmed(draft.token) === '') {
            errors.token =
                'Enter a token, or switch the auth mode to service account'
        }
    }

    const routeBaseUrl = trimmed(draft.routeBaseUrl)
    if (routeBaseUrl !== '') {
        const problem = httpUrlError(routeBaseUrl, 'The route base URL')
        if (problem !== null) errors.routeBaseUrl = problem
    }

    const ingressClass = trimmed(draft.ingressClass)
    if (
        ingressClass !== '' &&
        (ingressClass.length > 253 || !DNS_SUBDOMAIN.test(ingressClass))
    ) {
        errors.ingressClass =
            'Use a DNS-1123 subdomain: lowercase letters, digits, dots and dashes'
    }

    const storageClass = trimmed(draft.storageClass)
    if (
        storageClass !== '' &&
        (storageClass.length > 253 || !DNS_SUBDOMAIN.test(storageClass))
    ) {
        errors.storageClass =
            'Use a DNS-1123 subdomain: lowercase letters, digits, dots and dashes'
    }

    const gatewayName = trimmed(draft.gatewayName)
    const gatewayNamespace = trimmed(draft.gatewayNamespace)
    if ((gatewayName === '') !== (gatewayNamespace === '')) {
        errors.gatewayName = 'Set both the Gateway name and namespace'
    } else if (gatewayName !== '') {
        if (gatewayName.length > 253 || !DNS_SUBDOMAIN.test(gatewayName)) {
            errors.gatewayName = 'Use a DNS-1123 Gateway name'
        }
        if (gatewayNamespace.length > 63 || !DNS_LABEL.test(gatewayNamespace)) {
            errors.gatewayNamespace = 'Use a DNS-1123 namespace'
        }
    }

    if (
        draft.defaultCluster &&
        existing.some(
            (cluster) => cluster.id !== draft.id && cluster.defaultCluster
        )
    ) {
        errors.defaultCluster =
            'Another cluster is already the default; unset it first'
    }

    return errors
}

/**
 * A status word plus its tone. An unknown status is NOT dropped or mapped to
 * "Unknown": its own word is shown with the neutral tone so an operator can see
 * what the API said.
 */
export function clusterStatusView(
    status: string | null | undefined
): KubernetesStatusView {
    const word = trimmed(status)
    switch (word) {
        case 'ready':
            return { word: 'Ready', tone: 'live', known: true }
        case 'pending':
            return { word: 'Pending', tone: 'motion', known: true }
        case 'unreachable':
            return { word: 'Unreachable', tone: 'fault', known: true }
        case 'disabled':
            return { word: 'Disabled', tone: 'idle', known: true }
        default:
            return {
                word: word === '' ? 'Unknown' : word,
                tone: 'idle',
                known: false,
            }
    }
}

/** The one default row, if any. Validation refuses saving a second one. */
export function defaultClusterOf(
    clusters: readonly KubernetesClusterSummary[]
): KubernetesClusterSummary | null {
    return clusters.find((cluster) => cluster.defaultCluster) ?? null
}

export function runnerDraftFrom(
    options?: KubernetesRunnerOptionsView | null
): KubernetesRunnerDraft {
    return {
        clusterId: options?.clusterId ?? '',
        namespace: options?.namespace ?? 'default',
        deploymentName: options?.deploymentName ?? '',
        ingressHost: options?.ingress?.host ?? '',
        ingressClassName: options?.ingress?.className ?? '',
        gatewayName: options?.gateway?.name ?? '',
        gatewayNamespace: options?.gateway?.namespace ?? '',
        storageClass: options?.storageClass ?? '',
        secretRefs: (options?.secretRefs ?? []).join(', '),
        minReplicas:
            options?.autoscaling?.minReplicas === undefined ||
            options?.autoscaling?.minReplicas === null
                ? ''
                : String(options.autoscaling.minReplicas),
        maxReplicas:
            options?.autoscaling?.maxReplicas === undefined ||
            options?.autoscaling?.maxReplicas === null
                ? ''
                : String(options.autoscaling.maxReplicas),
        targetCpuUtilization:
            options?.autoscaling?.targetCpuUtilization === undefined ||
            options?.autoscaling?.targetCpuUtilization === null
                ? ''
                : String(options.autoscaling.targetCpuUtilization),
    }
}

/** Split comma/newline separated Secret names, trim, drop blanks, dedupe. */
export function secretRefList(value: string): string[] {
    const seen = new Set<string>()
    const names: string[] = []
    for (const part of value.split(/[,\n]/)) {
        const name = part.trim()
        if (name === '' || seen.has(name)) continue
        seen.add(name)
        names.push(name)
    }
    return names
}

/**
 * Validate the Kubernetes runner's saved options. Blank optional fields are
 * fine; a field that is set must be usable, and an HPA needs max > min.
 */
export function validateRunnerDraft(
    draft: KubernetesRunnerDraft
): KubernetesRunnerDraftErrors {
    const errors: KubernetesRunnerDraftErrors = {}
    const namespace = trimmed(draft.namespace)
    if (namespace === '') {
        errors.namespace = 'Enter a namespace'
    } else if (namespace.length > 63 || !DNS_LABEL.test(namespace)) {
        errors.namespace =
            'Use a DNS-1123 label: lowercase letters, digits and dashes'
    }

    const deploymentName = trimmed(draft.deploymentName)
    if (deploymentName === '') {
        errors.deploymentName = 'Enter a deployment name'
    } else if (deploymentName.length > 63 || !DNS_LABEL.test(deploymentName)) {
        errors.deploymentName =
            'Use a DNS-1123 label: lowercase letters, digits and dashes'
    }

    const ingressHost = trimmed(draft.ingressHost)
    if (ingressHost !== '' && !HOSTNAME.test(ingressHost)) {
        errors.ingressHost = 'Use a hostname without a scheme or path'
    }

    const ingressClassName = trimmed(draft.ingressClassName)
    if (
        ingressClassName !== '' &&
        (ingressClassName.length > 253 || !DNS_SUBDOMAIN.test(ingressClassName))
    ) {
        errors.ingressClassName = 'Use a DNS-1123 ingress class name'
    }

    const gatewayName = trimmed(draft.gatewayName)
    const gatewayNamespace = trimmed(draft.gatewayNamespace)
    if ((gatewayName === '') !== (gatewayNamespace === '')) {
        errors.gatewayName = 'Set both the Gateway name and namespace'
    } else if (gatewayName !== '') {
        if (gatewayName.length > 253 || !DNS_SUBDOMAIN.test(gatewayName)) {
            errors.gatewayName = 'Use a DNS-1123 Gateway name'
        }
        if (gatewayNamespace.length > 63 || !DNS_LABEL.test(gatewayNamespace)) {
            errors.gatewayNamespace = 'Use a DNS-1123 namespace'
        }
        if (ingressHost === '') {
            errors.ingressHost = 'Enter the host the HTTPRoute publishes'
        }
    }

    const storageClass = trimmed(draft.storageClass)
    if (
        storageClass !== '' &&
        (storageClass.length > 253 || !DNS_SUBDOMAIN.test(storageClass))
    ) {
        errors.storageClass = 'Use a DNS-1123 storage class name'
    }

    const refs = secretRefList(draft.secretRefs)
    const invalidRef = refs.find(
        (name) => name.length > 253 || !DNS_SUBDOMAIN.test(name)
    )
    if (invalidRef !== undefined) {
        errors.secretRefs = `'${invalidRef}' is not a valid Secret name`
    }

    const minReplicas = numberField(draft.minReplicas)
    const maxReplicas = numberField(draft.maxReplicas)
    if (
        minReplicas !== null &&
        (!Number.isInteger(minReplicas) || minReplicas < 0)
    ) {
        errors.minReplicas = 'Use a whole number of replicas (0 or more)'
    }
    if (
        maxReplicas !== null &&
        (!Number.isInteger(maxReplicas) || maxReplicas < 1)
    ) {
        errors.maxReplicas = 'Use a whole number of replicas (1 or more)'
    }
    if (
        minReplicas !== null &&
        maxReplicas !== null &&
        Number.isInteger(minReplicas) &&
        Number.isInteger(maxReplicas) &&
        maxReplicas <= minReplicas
    ) {
        errors.maxReplicas = 'Max replicas must be greater than min replicas'
    }

    const target = numberField(draft.targetCpuUtilization)
    if (
        target !== null &&
        (!Number.isInteger(target) || target < 1 || target > 100)
    ) {
        errors.targetCpuUtilization = 'Use a CPU percentage from 1 to 100'
    }

    return errors
}
