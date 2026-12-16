/**
 * Kubernetes runtime socket door primitive manifests (G05 F4).
 *
 * The workloads reach the node-local node-agent runtime socket through a
 * hostPath directory mounted at `/run/deployer-runtime`. That directory must
 * be prepared on every node by the runtime-door DaemonSet (installed with the
 * `deployer-runtime` Helm chart or applied by the operator). The runner never
 * guesses the host path: it requires `KUBERNETES_RUNTIME_DOOR_HOST_PATH` and
 * refuses with a typed FAILED_PRECONDITION when it is absent.
 */
import {
    DEFAULT_RUNTIME_DIR,
    DEFAULT_RUNTIME_TOKEN_PATH,
    DEFAULT_SOCKET_MODE,
    DEFAULT_TOKEN_MODE,
    DEFAULT_WORKLOAD_GID,
    DEFAULT_WORKLOAD_UID,
} from '../../base/workload-hardening'

export const KUBERNETES_RUNTIME_DOOR_NAME = 'deployer-runtime-door'
export const KUBERNETES_RUNTIME_VOLUME_NAME = 'deployer-runtime'
export const KUBERNETES_RUNTIME_TOKEN_VOLUME_NAME = 'deployer-runtime-token'

export type KubernetesRuntimeDoorInput = {
    readonly namespace: string
    readonly hostPath: string
    readonly socketPath?: string | undefined
    readonly tokenPath?: string | undefined
    readonly uid?: number
    readonly gid?: number
}

export type KubernetesRuntimeDoorManifests = {
    readonly daemonSet: Record<string, unknown>
    readonly configMap: Record<string, unknown>
}

function requireSafeHostPath(value: string): string {
    const trimmed = value.trim()
    if (
        !trimmed.startsWith('/') ||
        trimmed.includes('..') ||
        /\s/.test(trimmed)
    ) {
        throw new Error(
            `kubernetes runtime socket door hostPath ${JSON.stringify(value)} must be an absolute path without whitespace or '..'`
        )
    }
    return trimmed
}

/** Primitive manifests for the node-local runtime socket door DaemonSet. */
export function buildKubernetesRuntimeDoorManifests(
    input: KubernetesRuntimeDoorInput
): KubernetesRuntimeDoorManifests {
    const hostPath = requireSafeHostPath(input.hostPath)
    const uid = input.uid ?? DEFAULT_WORKLOAD_UID
    const gid = input.gid ?? DEFAULT_WORKLOAD_GID
    const socketPath = input.socketPath ?? `${DEFAULT_RUNTIME_DIR}/runtime.sock`
    const tokenPath = input.tokenPath ?? DEFAULT_RUNTIME_TOKEN_PATH
    const labels = {
        'app.kubernetes.io/name': KUBERNETES_RUNTIME_DOOR_NAME,
        'app.kubernetes.io/managed-by': 'deployer',
    }
    return {
        configMap: {
            apiVersion: 'v1',
            kind: 'ConfigMap',
            metadata: {
                name: KUBERNETES_RUNTIME_DOOR_NAME,
                namespace: input.namespace,
                labels,
            },
            data: {
                hostPath,
                mountPath: DEFAULT_RUNTIME_DIR,
                socketPath,
                tokenPath,
                socketMode: DEFAULT_SOCKET_MODE.toString(8),
                tokenMode: DEFAULT_TOKEN_MODE.toString(8),
                uid: String(uid),
                gid: String(gid),
            },
        },
        daemonSet: {
            apiVersion: 'apps/v1',
            kind: 'DaemonSet',
            metadata: {
                name: KUBERNETES_RUNTIME_DOOR_NAME,
                namespace: input.namespace,
                labels,
            },
            spec: {
                selector: { matchLabels: labels },
                template: {
                    metadata: { labels },
                    spec: {
                        securityContext: {
                            runAsNonRoot: false,
                            seccompProfile: { type: 'RuntimeDefault' },
                        },
                        containers: [
                            {
                                name: 'runtime-door',
                                image: 'busybox:1.36',
                                command: [
                                    '/bin/sh',
                                    '-c',
                                    `mkdir -p ${DEFAULT_RUNTIME_DIR} && chown ${String(uid)}:${String(gid)} ${DEFAULT_RUNTIME_DIR} && chmod 0750 ${DEFAULT_RUNTIME_DIR} && sleep infinity`,
                                ],
                                securityContext: {
                                    runAsUser: 0,
                                    runAsGroup: 0,
                                    allowPrivilegeEscalation: false,
                                    readOnlyRootFilesystem: true,
                                    capabilities: {
                                        drop: ['ALL'],
                                        add: [
                                            'CHOWN',
                                            'FOWNER',
                                            'DAC_OVERRIDE',
                                        ],
                                    },
                                    seccompProfile: {
                                        type: 'RuntimeDefault',
                                    },
                                },
                                resources: {
                                    requests: {
                                        cpu: '10m',
                                        memory: '16Mi',
                                        'ephemeral-storage': '16Mi',
                                    },
                                    limits: {
                                        cpu: '50m',
                                        memory: '64Mi',
                                        'ephemeral-storage': '64Mi',
                                    },
                                },
                                volumeMounts: [
                                    {
                                        name: KUBERNETES_RUNTIME_VOLUME_NAME,
                                        mountPath: DEFAULT_RUNTIME_DIR,
                                    },
                                ],
                            },
                        ],
                        volumes: [
                            {
                                name: KUBERNETES_RUNTIME_VOLUME_NAME,
                                hostPath: {
                                    path: hostPath,
                                    type: 'DirectoryOrCreate',
                                },
                            },
                        ],
                    },
                },
            },
        },
    }
}
