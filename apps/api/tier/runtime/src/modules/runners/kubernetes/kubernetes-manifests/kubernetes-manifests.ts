/**
 * Pure Kubernetes manifest builder.
 *
 * The runner turns a prepared artifact into a workload here, with no cluster
 * contact, so the exact payload it applies is testable and reviewable. The API
 * client only sends what this module returns.
 *
 * Every optional piece of the workload (Ingress/HTTPRoute, PVCs, HPA, secret
 * refs) is emitted only when it is configured: a missing feature is absent from
 * the manifest, never approximated by a claim the runner cannot back.
 */
import {
    buildKubernetesNetworkPolicy,
    buildKubernetesPodDisruptionBudget,
    buildWorkloadHardening,
    DEFAULT_RUNTIME_DIR,
    kubernetesHardening,
    type WorkloadHardeningSpec,
} from '../../base/workload-hardening'
import { WORKLOAD_TOKEN_MOUNT_DIR } from '../../base/workload-runtime.guard'
import {
    buildKubernetesRuntimeDoorManifests,
    KUBERNETES_RUNTIME_TOKEN_VOLUME_NAME,
    KUBERNETES_RUNTIME_VOLUME_NAME,
    type KubernetesRuntimeDoorManifests,
} from '../runtime-door/kubernetes-runtime-door'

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

/** An Ingress host. `scheme` is only used to build the published URL. */
export type KubernetesIngressConfig = {
    readonly host: string
    readonly className?: string | undefined
    readonly tlsSecretName?: string | undefined
    readonly scheme?: 'http' | 'https' | undefined
}

/** A Gateway API parent. An HTTPRoute is emitted instead of an Ingress. */
export type KubernetesGatewayConfig = {
    readonly name: string
    readonly namespace: string
    readonly host: string
}

/** One PVC-backed storage entry, mounted into the app container. */
export type KubernetesStorageConfig = {
    readonly name: string
    readonly size: string
    readonly storageClassName?: string | undefined
    readonly mountPath: string
    readonly readOnly?: boolean | undefined
}

/** A tmpfs mount: an `emptyDir` with `medium: Memory`, not a PVC. */
export type KubernetesEmptyDirConfig = {
    readonly name: string
    readonly mountPath: string
    readonly readOnly?: boolean | undefined
}

export type KubernetesAutoscalingConfig = {
    readonly minReplicas: number
    readonly maxReplicas: number
    /** Average CPU utilization target; defaults to 70. */
    readonly targetCpuUtilization?: number | undefined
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
    /** Ingress host. Ignored when a gateway is configured. */
    readonly ingress?: KubernetesIngressConfig | null | undefined
    /** Gateway API parent. Emits an HTTPRoute instead of an Ingress. */
    readonly gateway?: KubernetesGatewayConfig | null | undefined
    /** PVC-backed mounts; one PVC per entry. */
    readonly storage?: readonly KubernetesStorageConfig[] | undefined
    /** tmpfs mounts; one memory-backed `emptyDir` per entry. */
    readonly emptyDirs?: readonly KubernetesEmptyDirConfig[] | undefined
    /** Secret names injected with `envFrom`; values never appear in a manifest. */
    readonly secretRefs?: readonly string[] | undefined
    /** HPA bounds; an HPA is emitted only when `maxReplicas > minReplicas`. */
    readonly autoscaling?: KubernetesAutoscalingConfig | null | undefined
    /** Shared workload hardening spec; securityContext is always enforced. */
    readonly hardening?: WorkloadHardeningSpec | undefined
    /** Explicit hostPath for the node-local runtime socket door, when enabled. */
    readonly runtimeDoor?:
        | {
              readonly hostPath: string
              readonly socketPath?: string | undefined
              readonly tokenPath?: string | undefined
              readonly uid?: number | undefined
              readonly gid?: number | undefined
          }
        | null
        | undefined
    /** Trusted per-deployment host token directory mounted read-only at the token mount target. */
    readonly runtimeTokenHostPath?: string | null | undefined
}

export type KubernetesManifests = {
    readonly deployment: Record<string, unknown>
    readonly service: Record<string, unknown>
    /** Labels the Deployment's selector uses; also the Service's pod selector. */
    readonly selector: Readonly<Record<string, string>>
    readonly ingress?: Record<string, unknown>
    readonly httpRoute?: Record<string, unknown>
    readonly persistentVolumeClaims?: readonly Record<string, unknown>[]
    readonly horizontalPodAutoscaler?: Record<string, unknown>
    readonly networkPolicy?: Record<string, unknown>
    readonly podDisruptionBudget?: Record<string, unknown>
    readonly runtimeDoor?: KubernetesRuntimeDoorManifests
}

export type KubernetesRouteReachability = 'public' | 'cluster-local'

const MAX_KUBERNETES_NAME_LENGTH = 63
const DEFAULT_HPA_CPU_UTILIZATION = 70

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

function persistentVolumeClaimManifest(
    input: KubernetesManifestInput,
    storage: KubernetesStorageConfig,
    labels: Readonly<Record<string, string>>
): Record<string, unknown> {
    return {
        apiVersion: 'v1',
        kind: 'PersistentVolumeClaim',
        metadata: {
            name: storage.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            accessModes: ['ReadWriteOnce'],
            resources: { requests: { storage: storage.size } },
            ...(storage.storageClassName === undefined ||
            storage.storageClassName === ''
                ? {}
                : { storageClassName: storage.storageClassName }),
            volumeMode: 'Filesystem',
        },
    }
}

function horizontalPodAutoscalerManifest(
    input: KubernetesManifestInput,
    autoscaling: KubernetesAutoscalingConfig,
    labels: Readonly<Record<string, string>>
): Record<string, unknown> | null {
    const minReplicas = Math.max(0, Math.trunc(autoscaling.minReplicas))
    const maxReplicas = Math.max(0, Math.trunc(autoscaling.maxReplicas))
    if (maxReplicas <= minReplicas || maxReplicas < 1) return null
    const target = Math.min(
        100,
        Math.max(
            1,
            Math.trunc(
                autoscaling.targetCpuUtilization ?? DEFAULT_HPA_CPU_UTILIZATION
            )
        )
    )
    return {
        apiVersion: 'autoscaling/v2',
        kind: 'HorizontalPodAutoscaler',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            scaleTargetRef: {
                apiVersion: 'apps/v1',
                kind: 'Deployment',
                name: input.name,
            },
            minReplicas,
            maxReplicas,
            metrics: [
                {
                    type: 'Resource',
                    resource: {
                        name: 'cpu',
                        target: {
                            type: 'Utilization',
                            averageUtilization: target,
                        },
                    },
                },
            ],
        },
    }
}

function ingressManifest(
    input: KubernetesManifestInput,
    ingress: KubernetesIngressConfig,
    labels: Readonly<Record<string, string>>
): Record<string, unknown> {
    const host = ingress.host.trim()
    return {
        apiVersion: 'networking.k8s.io/v1',
        kind: 'Ingress',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            ...(ingress.className === undefined ||
            ingress.className.trim() === ''
                ? {}
                : { ingressClassName: ingress.className.trim() }),
            rules: [
                {
                    host,
                    http: {
                        paths: [
                            {
                                path: '/',
                                pathType: 'Prefix',
                                backend: {
                                    service: {
                                        name: input.name,
                                        port: { number: input.port },
                                    },
                                },
                            },
                        ],
                    },
                },
            ],
            ...(ingress.tlsSecretName === undefined ||
            ingress.tlsSecretName.trim() === ''
                ? {}
                : {
                      tls: [
                          {
                              hosts: [host],
                              secretName: ingress.tlsSecretName.trim(),
                          },
                      ],
                  }),
        },
    }
}

function httpRouteManifest(
    input: KubernetesManifestInput,
    gateway: KubernetesGatewayConfig,
    labels: Readonly<Record<string, string>>
): Record<string, unknown> {
    return {
        apiVersion: 'gateway.networking.k8s.io/v1',
        kind: 'HTTPRoute',
        metadata: {
            name: input.name,
            namespace: input.namespace,
            labels,
        },
        spec: {
            parentRefs: [
                {
                    name: gateway.name,
                    namespace: gateway.namespace,
                },
            ],
            hostnames: [gateway.host.trim()],
            rules: [
                {
                    matches: [
                        {
                            path: {
                                type: 'PathPrefix',
                                value: '/',
                            },
                        },
                    ],
                    backendRefs: [
                        {
                            name: input.name,
                            port: input.port,
                        },
                    ],
                },
            ],
        },
    }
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
    const hardeningSpec = input.hardening ?? buildWorkloadHardening()
    const includeTmpfs =
        input.hardening !== undefined && hardeningSpec.tmpfs.length > 0
    const hardening = kubernetesHardening(hardeningSpec, { includeTmpfs })
    const baseResources = kubernetesResources(input.resources)
    const resources =
        input.hardening === undefined
            ? baseResources
            : {
                  ...(baseResources ?? {}),
                  requests: {
                      ...((baseResources?.requests as Record<
                          string,
                          string
                      > | null) ?? {}),
                      ...hardening.resources.requests,
                  },
                  limits: {
                      ...((baseResources?.limits as Record<
                          string,
                          string
                      > | null) ?? {}),
                      ...hardening.resources.limits,
                  },
              }
    const env = envManifest(input.env)
    const storage = input.storage ?? []
    const emptyDirs = input.emptyDirs ?? []
    const tmpfsVolumes = hardening.tmpfsVolumes
    const tmpfsVolumeSpecs = hardening.tmpfsVolumeSpecs
    const runtimeDoor = input.runtimeDoor ?? null
    const runtimeTokenHostPath = input.runtimeTokenHostPath ?? null
    const secretRefs = (input.secretRefs ?? [])
        .map((name) => name.trim())
        .filter((name) => name !== '')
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
        securityContext: hardening.containerSecurityContext,
        ...(env.length === 0 ? {} : { env }),
        ...(secretRefs.length === 0
            ? {}
            : {
                  envFrom: secretRefs.map((name) => ({
                      secretRef: { name },
                  })),
              }),
        ports: [{ name: 'http', containerPort: input.port, protocol: 'TCP' }],
        ...(resources === null ? {} : { resources }),
        ...(storage.length === 0 &&
        emptyDirs.length === 0 &&
        tmpfsVolumes.length === 0 &&
        runtimeDoor === null &&
        runtimeTokenHostPath === null
            ? {}
            : {
                  volumeMounts: [
                      ...storage.map((entry) => ({
                          name: entry.name,
                          mountPath: entry.mountPath,
                          ...(entry.readOnly === true
                              ? { readOnly: true }
                              : {}),
                      })),
                      ...emptyDirs.map((entry) => ({
                          name: entry.name,
                          mountPath: entry.mountPath,
                          ...(entry.readOnly === true
                              ? { readOnly: true }
                              : {}),
                      })),
                      ...tmpfsVolumes.map((entry) => ({
                          name: entry.name,
                          mountPath: entry.mountPath,
                      })),
                      ...(runtimeDoor === null
                          ? []
                          : [
                                {
                                    name: KUBERNETES_RUNTIME_VOLUME_NAME,
                                    mountPath: DEFAULT_RUNTIME_DIR,
                                },
                            ]),
                      ...(runtimeTokenHostPath === null
                          ? []
                          : [
                                {
                                    name: KUBERNETES_RUNTIME_TOKEN_VOLUME_NAME,
                                    mountPath: WORKLOAD_TOKEN_MOUNT_DIR,
                                    readOnly: true,
                                },
                            ]),
                  ],
              }),
        ...(input.readinessProbe === undefined || input.readinessProbe === null
            ? {}
            : { readinessProbe: probeManifest(input.readinessProbe) }),
        ...(input.livenessProbe === undefined || input.livenessProbe === null
            ? {}
            : { livenessProbe: probeManifest(input.livenessProbe) }),
    }

    const podVolumes = [
        ...storage.map((entry) => ({
            name: entry.name,
            persistentVolumeClaim: { claimName: entry.name },
        })),
        ...emptyDirs.map((entry) => ({
            name: entry.name,
            emptyDir: { medium: 'Memory' },
        })),
        ...tmpfsVolumeSpecs,
        ...(runtimeDoor === null
            ? []
            : [
                  {
                      name: KUBERNETES_RUNTIME_VOLUME_NAME,
                      hostPath: {
                          path: runtimeDoor.hostPath,
                          type: 'Directory',
                      },
                  },
              ]),
        ...(runtimeTokenHostPath === null
            ? []
            : [
                  {
                      name: KUBERNETES_RUNTIME_TOKEN_VOLUME_NAME,
                      hostPath: {
                          path: runtimeTokenHostPath,
                          type: 'Directory',
                      },
                  },
              ]),
    ]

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
                    securityContext: hardening.podSecurityContext,
                    ...(input.serviceAccountName === undefined ||
                    input.serviceAccountName === null ||
                    input.serviceAccountName === ''
                        ? {}
                        : {
                              serviceAccountName: input.serviceAccountName,
                          }),
                    ...(podVolumes.length === 0 ? {} : { volumes: podVolumes }),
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

    const persistentVolumeClaims = storage.map((entry) =>
        persistentVolumeClaimManifest(input, entry, labels)
    )
    const horizontalPodAutoscaler =
        input.autoscaling === undefined || input.autoscaling === null
            ? null
            : horizontalPodAutoscalerManifest(input, input.autoscaling, labels)
    const gateway = input.gateway ?? null
    const ingress =
        gateway === null &&
        input.ingress !== undefined &&
        input.ingress !== null
            ? input.ingress
            : null

    return {
        deployment,
        service,
        selector,
        ...(ingress === null
            ? {}
            : { ingress: ingressManifest(input, ingress, labels) }),
        ...(gateway === null
            ? {}
            : { httpRoute: httpRouteManifest(input, gateway, labels) }),
        ...(persistentVolumeClaims.length === 0
            ? {}
            : { persistentVolumeClaims }),
        ...(horizontalPodAutoscaler === null
            ? {}
            : { horizontalPodAutoscaler }),
        networkPolicy: buildKubernetesNetworkPolicy({
            name: input.name,
            namespace: input.namespace,
            labels,
            selector,
            port: input.port,
        }),
        podDisruptionBudget: buildKubernetesPodDisruptionBudget({
            name: input.name,
            namespace: input.namespace,
            labels,
            selector,
            minAvailable: Math.max(
                0,
                Math.min(1, Math.trunc(input.replicas - 1))
            ),
        }),
        ...(runtimeDoor === null
            ? {}
            : {
                  runtimeDoor: buildKubernetesRuntimeDoorManifests({
                      namespace: input.namespace,
                      hostPath: runtimeDoor.hostPath,
                      socketPath: runtimeDoor.socketPath,
                      tokenPath: runtimeDoor.tokenPath,
                      uid: runtimeDoor.uid,
                      gid: runtimeDoor.gid,
                  }),
              }),
    }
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

/**
 * The published route target and whether the platform ingress can actually
 * reach it.
 *
 * Precedence mirrors what the runner applies: an Ingress host (or an HTTPRoute
 * host) is public; an operator-provided `routeBaseUrl` is public; otherwise the
 * only honest answer is the in-cluster Service DNS name, which is
 * `cluster-local` and must be reported as such.
 */
export function kubernetesRouteUrl(input: {
    readonly serviceName: string
    readonly namespace: string
    readonly port: number
    readonly ingress?:
        | {
              readonly host: string
              readonly scheme?: 'http' | 'https' | undefined
          }
        | null
        | undefined
    readonly routeBaseUrl?: string | null | undefined
}): {
    readonly url: string
    readonly reachability: KubernetesRouteReachability
} {
    const host = input.ingress?.host.trim() ?? ''
    if (host !== '') {
        const scheme = input.ingress?.scheme ?? 'https'
        return { url: `${scheme}://${host}`, reachability: 'public' }
    }
    const base = input.routeBaseUrl?.trim().replace(/\/+$/, '') ?? ''
    if (base !== '') {
        return { url: base, reachability: 'public' }
    }
    return {
        url: kubernetesServiceUrl({
            serviceName: input.serviceName,
            namespace: input.namespace,
            port: input.port,
        }),
        reachability: 'cluster-local',
    }
}
