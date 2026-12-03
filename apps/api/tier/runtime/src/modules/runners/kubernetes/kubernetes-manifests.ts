/**
 * Pure Kubernetes manifest builder.
 *
 * The runner turns a prepared artifact into a Deployment + Service here, with no
 * cluster contact, so the exact payload it applies is testable and reviewable.
 * The API client only sends what this module returns.
 */

export type KubernetesResourceRequirements = {
    /** CPU cap in cores (the service's `cpuShares`). */
    readonly cpuShares?: number | undefined
    /** Memory cap in bytes. */
    readonly memoryLimitBytes?: number | undefined
    /** CPU the scheduler reserves; absent means the cap. */
    readonly cpuReservationShares?: number | undefined
    /** Memory the scheduler reserves; absent means the cap. */
    readonly memoryReservationBytes?: number | undefined
}

export type KubernetesProbe = {
    /** HTTP path; ignored when `command` is set. */
    readonly path?: string | undefined
    /** Container port the HTTP probe targets. */
    readonly port: number
    readonly scheme?: 'http' | 'https' | undefined
    /** Shell command run in the container instead of the HTTP probe. */
    readonly command?: string | null | undefined
    readonly initialDelaySeconds?: number | undefined
    readonly periodSeconds?: number | undefined
    readonly timeoutSeconds?: number | undefined
    readonly failureThreshold?: number | undefined
}

export type KubernetesManifestInput = {
    /** Deployment and Service name (already DNS-1123 valid). */
    readonly name: string
    readonly namespace: string
    readonly image: string
    readonly replicas: number
    /** Container and Service port. */
    readonly port: number
    /** Managed labels applied to both objects and the pod template. */
    readonly labels: Readonly<Record<string, string>>
    readonly env?: Readonly<Record<string, string>> | undefined
    readonly command?: readonly string[] | null | undefined
    readonly args?: readonly string[] | null | undefined
    readonly serviceAccountName?: string | null | undefined
    readonly resources?: KubernetesResourceRequirements | undefined
    readonly readinessProbe?: KubernetesProbe | null | undefined
    readonly livenessProbe?: KubernetesProbe | null | undefined
    /** Whole-rollout budget; Kubernetes fails a stuck rollout after it. */
    readonly progressDeadlineSeconds?: number | undefined
}

export type KubernetesManifests = {
    readonly deployment: Record<string, unknown>
    readonly service: Record<string, unknown>
    /** Labels the Deployment's selector uses; also the Service's pod selector. */
    readonly selector: Readonly<Record<string, string>>
}

const MAX_KUBERNETES_NAME_LENGTH = 63

/** A DNS-1123 label Kubernetes accepts for a Deployment/Service. */
export function kubernetesName(value: string, fallback = 'app'): string {
    const normalized = value
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, MAX_KUBERNETES_NAME_LENGTH)
        .replace(/-+$/g, '')
    return normalized === '' ? fallback : normalized
}

/**
 * A Kubernetes label value: at most 63 chars, alphanumeric ends, and only
 * alphanumerics, `-`, `_` and `.` inside. Returns null when nothing valid is left.
 */
export function kubernetesLabelValue(value: string): string | null {
    const normalized = value
        .trim()
        .replace(/[^A-Za-z0-9_.-]+/g, '-')
        .slice(0, MAX_KUBERNETES_NAME_LENGTH)
        .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
    return normalized === '' ? null : normalized
}

/**
 * Keep only labels Kubernetes accepts: a valid (optional DNS-prefixed) key and a
 * sanitized value. A dropped label is metadata, never a reason to fail a deploy.
 */
export function kubernetesSafeLabels(
    labels: Readonly<Record<string, string>>
): Record<string, string> {
    const safe: Record<string, string> = {}
    for (const [key, rawValue] of Object.entries(labels)) {
        const trimmedKey = key.trim()
        if (!isKubernetesLabelKey(trimmedKey)) continue
        const value = kubernetesLabelValue(rawValue)
        if (value === null) continue
        safe[trimmedKey] = value
    }
    return safe
}

function isKubernetesLabelKey(key: string): boolean {
    const slash = key.indexOf('/')
    const prefix = slash === -1 ? '' : key.slice(0, slash)
    const name = slash === -1 ? key : key.slice(slash + 1)
    if (prefix !== '') {
        if (prefix.length > 253) return false
        if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(prefix)) return false
    }
    return (
        name.length > 0 &&
        name.length <= MAX_KUBERNETES_NAME_LENGTH &&
        /^[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/.test(name)
    )
}

function cpuQuantity(cores: number | undefined): string | null {
    if (cores === undefined || !Number.isFinite(cores) || cores <= 0) {
        return null
    }
    return `${String(Math.max(1, Math.round(cores * 1_000)))}m`
}

function memoryQuantity(bytes: number | undefined): string | null {
    if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
        return null
    }
    return `${String(Math.max(1, Math.round(bytes / 1_048_576)))}Mi`
}

/** Requests are the reservation (or the cap); limits are the cap. */
export function kubernetesResources(
    resources: KubernetesResourceRequirements | undefined
): Record<string, unknown> | null {
    if (resources === undefined) return null
    const cpuRequest = cpuQuantity(
        resources.cpuReservationShares ?? resources.cpuShares
    )
    const cpuLimit = cpuQuantity(resources.cpuShares)
    const memoryRequest = memoryQuantity(
        resources.memoryReservationBytes ?? resources.memoryLimitBytes
    )
    const memoryLimit = memoryQuantity(resources.memoryLimitBytes)
    const requests = {
        ...(cpuRequest === null ? {} : { cpu: cpuRequest }),
        ...(memoryRequest === null ? {} : { memory: memoryRequest }),
    }
    const limits = {
        ...(cpuLimit === null ? {} : { cpu: cpuLimit }),
        ...(memoryLimit === null ? {} : { memory: memoryLimit }),
    }
    if (
        Object.keys(requests).length === 0 &&
        Object.keys(limits).length === 0
    ) {
        return null
    }
    return {
        ...(Object.keys(requests).length === 0 ? {} : { requests }),
        ...(Object.keys(limits).length === 0 ? {} : { limits }),
    }
}

function probeManifest(probe: KubernetesProbe): Record<string, unknown> {
    const command = probe.command?.trim() ?? ''
    return {
        ...(command === ''
            ? {
                  httpGet: {
                      path: probe.path?.startsWith('/')
                          ? probe.path
                          : `/${probe.path ?? ''}`,
                      port: probe.port,
                      scheme: probe.scheme ?? 'http',
                  },
              }
            : {
                  exec: {
                      command: ['/bin/sh', '-c', command],
                  },
              }),
        initialDelaySeconds: Math.max(
            0,
            Math.trunc(probe.initialDelaySeconds ?? 0)
        ),
        periodSeconds: Math.max(1, Math.trunc(probe.periodSeconds ?? 10)),
        timeoutSeconds: Math.max(1, Math.trunc(probe.timeoutSeconds ?? 1)),
        successThreshold: 1,
        failureThreshold: Math.max(1, Math.trunc(probe.failureThreshold ?? 3)),
    }
}

function envManifest(
    env: Readonly<Record<string, string>> | undefined
): { name: string; value: string }[] {
    if (env === undefined) return []
    return Object.entries(env)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, value]) => ({ name, value }))
}

export function buildKubernetesManifests(
    input: KubernetesManifestInput
): KubernetesManifests {
    const selector = {
        'app.kubernetes.io/name': input.name,
        'app.kubernetes.io/instance': input.name,
    }
    const labels = {
        ...input.labels,
        ...selector,
        'app.kubernetes.io/managed-by': 'deployer',
    }
    const resources = kubernetesResources(input.resources)
    const env = envManifest(input.env)
    const container = {
        name: 'app',
        image: input.image,
        // The platform may reuse a tag for a new build; matching the Docker
        // runner's pull-on-deploy semantics requires Always, not IfNotPresent.
        imagePullPolicy: 'Always',
        ...(input.command === undefined ||
        input.command === null ||
        input.command.length === 0
            ? {}
            : { command: [...input.command] }),
        ...(input.args === undefined ||
        input.args === null ||
        input.args.length === 0
            ? {}
            : { args: [...input.args] }),
        ...(env.length === 0 ? {} : { env }),
        ports: [{ name: 'http', containerPort: input.port, protocol: 'TCP' }],
        ...(resources === null ? {} : { resources }),
        ...(input.readinessProbe === undefined || input.readinessProbe === null
            ? {}
            : { readinessProbe: probeManifest(input.readinessProbe) }),
        ...(input.livenessProbe === undefined || input.livenessProbe === null
            ? {}
            : { livenessProbe: probeManifest(input.livenessProbe) }),
    }

    const deployment = {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            replicas: Math.max(0, Math.trunc(input.replicas)),
            progressDeadlineSeconds: Math.max(
                1,
                Math.trunc(input.progressDeadlineSeconds ?? 900)
            ),
            selector: { matchLabels: selector },
            template: {
                metadata: { labels },
                spec: {
                    ...(input.serviceAccountName === undefined ||
                    input.serviceAccountName === null ||
                    input.serviceAccountName === ''
                        ? {}
                        : {
                              serviceAccountName: input.serviceAccountName,
                          }),
                    containers: [container],
                },
            },
        },
    }

    const service = {
        apiVersion: 'v1',
        kind: 'Service',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            type: 'ClusterIP',
            selector,
            ports: [
                {
                    name: 'http',
                    protocol: 'TCP',
                    port: input.port,
                    targetPort: input.port,
                },
            ],
        },
    }

    return { deployment, service, selector }
}

/**
 * The URL a Service is reachable at from INSIDE the cluster, or the operator's
 * `KUBERNETES_ROUTE_BASE_URL` when one is configured (an ingress/LB the platform
 * Traefik can actually dial).
 */
export function kubernetesServiceUrl(input: {
    readonly serviceName: string
    readonly namespace: string
    readonly port: number
    readonly routeBaseUrl?: string | null | undefined
}): string {
    const base = input.routeBaseUrl?.trim() ?? ''
    if (base !== '') return base
    return `http://${input.serviceName}.${input.namespace}.svc.cluster.local:${String(input.port)}`
}
