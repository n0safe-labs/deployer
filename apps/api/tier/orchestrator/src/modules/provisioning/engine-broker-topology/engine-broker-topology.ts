/**
 * Pure topology policy for the engine capability broker split.
 *
 * Exactly one dedicated `engine-broker` service may mount the host Docker
 * socket. Tier consumers (`runtime`, `fleet`, `bff`, `orchestrator`) never
 * mount `/var/run/docker.sock`; they receive the broker socket volume and
 * `NODE_AGENT_ENGINE_BROKER_SOCKET`. The node agent never keeps the host
 * Docker socket and mounts the broker socket only when it itself brokers.
 */

export const ENGINE_BROKER_SERVICE_NAME = 'engine-broker'
export const ENGINE_BROKER_DOCKER_SOCKET_PATH = '/var/run/docker.sock'
export const ENGINE_BROKER_VOLUME = 'deployer-engine-broker-run'
export const ENGINE_BROKER_RUN_DIR = '/run/deployer-engine-broker'
export const ENGINE_BROKER_SOCKET_PATH = `${ENGINE_BROKER_RUN_DIR}/engine-broker.sock`
export const ENGINE_BROKER_SOCKET_ENV = 'NODE_AGENT_ENGINE_BROKER_SOCKET'
export const NODE_AGENT_SERVICE_NAME = 'node-agent'

export const ENGINE_BROKER_CONSUMERS = [
    'runtime',
    'fleet',
    'bff',
    'orchestrator',
] as const
export type EngineBrokerConsumerRole = (typeof ENGINE_BROKER_CONSUMERS)[number]

export type EngineBrokerRole =
    'engine-broker' | 'node-agent' | 'consumer' | 'unknown'

export type EngineBrokerMountInput = {
    readonly type?: string
    readonly source?: string
    readonly target: string
    readonly readOnly?: boolean
}

export type EngineBrokerServiceInput = {
    readonly name: string
    readonly mounts?: readonly EngineBrokerMountInput[]
    readonly env?: Readonly<Record<string, string | undefined>>
    /** Only meaningful for node-agent: true when it runs the broker itself. */
    readonly brokers?: boolean
}

export type EngineBrokerWiringViolation =
    | {
          readonly code: 'unknown_service_socket_mount'
          readonly service: string
          readonly message: string
      }
    | {
          readonly code: 'consumer_host_socket_mount'
          readonly service: string
          readonly role: EngineBrokerConsumerRole
          readonly message: string
      }
    | {
          readonly code: 'missing_broker_socket_volume'
          readonly service: string
          readonly message: string
      }
    | {
          readonly code: 'missing_broker_socket_env'
          readonly service: string
          readonly message: string
      }
    | {
          readonly code: 'unexpected_broker_socket_mount'
          readonly service: string
          readonly message: string
      }
    | {
          readonly code: 'missing_broker_docker_socket'
          readonly service: string
          readonly message: string
      }
    | {
          readonly code: 'missing_engine_broker_service'
          readonly message: string
      }
    | {
          readonly code: 'multiple_engine_broker_services'
          readonly services: readonly string[]
          readonly message: string
      }

export type EngineBrokerConsumerPlan = {
    readonly service: string
    readonly role: EngineBrokerConsumerRole
    readonly socketPath: string
    readonly volume: string
}

export type EngineBrokerWiringPlan = {
    readonly broker: {
        readonly service: string
        readonly socketPath: string
        readonly volume: string
    }
    readonly consumers: readonly EngineBrokerConsumerPlan[]
    readonly nodeAgent: {
        readonly service: string
        readonly brokers: boolean
    } | null
    readonly allowedDockerSocketMounts: readonly string[]
}

export type EngineBrokerWiringResult =
    | { readonly ok: true; readonly plan: EngineBrokerWiringPlan }
    | {
          readonly ok: false
          readonly violations: readonly EngineBrokerWiringViolation[]
      }

function classifyService(name: string): {
    readonly role: EngineBrokerRole
    readonly consumer?: EngineBrokerConsumerRole
} {
    const normalized = name.trim().toLowerCase()
    if (
        normalized === ENGINE_BROKER_SERVICE_NAME ||
        normalized === `svc-${ENGINE_BROKER_SERVICE_NAME}` ||
        normalized.endsWith(`-${ENGINE_BROKER_SERVICE_NAME}`)
    ) {
        return { role: 'engine-broker' }
    }
    if (
        normalized === NODE_AGENT_SERVICE_NAME ||
        normalized === `svc-${NODE_AGENT_SERVICE_NAME}` ||
        normalized.endsWith(`-${NODE_AGENT_SERVICE_NAME}`)
    ) {
        return { role: 'node-agent' }
    }
    for (const consumer of ENGINE_BROKER_CONSUMERS) {
        if (
            normalized === consumer ||
            normalized === `svc-${consumer}` ||
            normalized.endsWith(`-${consumer}`) ||
            normalized.endsWith(`-svc-${consumer}`)
        ) {
            return { role: 'consumer', consumer }
        }
    }
    return { role: 'unknown' }
}

function isDockerSocketPath(value: string | undefined): boolean {
    if (typeof value !== 'string') return false
    const normalized = value.trim()
    return (
        normalized === ENGINE_BROKER_DOCKER_SOCKET_PATH ||
        normalized.endsWith(ENGINE_BROKER_DOCKER_SOCKET_PATH)
    )
}

function mountsDockerSocket(service: EngineBrokerServiceInput): boolean {
    return (service.mounts ?? []).some(
        (mount) =>
            isDockerSocketPath(mount.source) || isDockerSocketPath(mount.target)
    )
}

function hasBrokerSocketVolume(service: EngineBrokerServiceInput): boolean {
    return (service.mounts ?? []).some(
        (mount) =>
            (mount.type === undefined || mount.type === 'volume') &&
            mount.source === ENGINE_BROKER_VOLUME &&
            mount.target === ENGINE_BROKER_RUN_DIR
    )
}

function hasBrokerSocketEnv(service: EngineBrokerServiceInput): boolean {
    const value = service.env?.[ENGINE_BROKER_SOCKET_ENV]
    return (
        typeof value === 'string' && value.trim() === ENGINE_BROKER_SOCKET_PATH
    )
}

function hasAnyBrokerSocketWiring(service: EngineBrokerServiceInput): boolean {
    const env = service.env?.[ENGINE_BROKER_SOCKET_ENV]
    return (
        hasBrokerSocketVolume(service) ||
        (typeof env === 'string' && env.trim().length > 0)
    )
}

/** Plan broker wiring or return typed violations for unsafe/incomplete topology. */
export function planEngineBrokerWiring(
    services: readonly EngineBrokerServiceInput[]
): EngineBrokerWiringResult {
    const violations: EngineBrokerWiringViolation[] = []
    const brokers: string[] = []
    const consumers: EngineBrokerConsumerPlan[] = []
    let nodeAgent: EngineBrokerWiringPlan['nodeAgent'] = null

    for (const service of services) {
        const classified = classifyService(service.name)
        const hostSocket = mountsDockerSocket(service)

        if (classified.role === 'engine-broker') {
            brokers.push(service.name)
            if (!hostSocket) {
                violations.push({
                    code: 'missing_broker_docker_socket',
                    service: service.name,
                    message: `The engine-broker service '${service.name}' must mount ${ENGINE_BROKER_DOCKER_SOCKET_PATH}`,
                })
            }
            if (!hasBrokerSocketVolume(service)) {
                violations.push({
                    code: 'missing_broker_socket_volume',
                    service: service.name,
                    message: `The engine-broker service '${service.name}' must mount volume '${ENGINE_BROKER_VOLUME}' at '${ENGINE_BROKER_RUN_DIR}'`,
                })
            }
            if (!hasBrokerSocketEnv(service)) {
                violations.push({
                    code: 'missing_broker_socket_env',
                    service: service.name,
                    message: `The engine-broker service '${service.name}' must set ${ENGINE_BROKER_SOCKET_ENV}=${ENGINE_BROKER_SOCKET_PATH}`,
                })
            }
            continue
        }

        if (classified.role === 'consumer') {
            const role = classified.consumer
            if (role === undefined) continue
            if (hostSocket) {
                violations.push({
                    code: 'consumer_host_socket_mount',
                    service: service.name,
                    role,
                    message: `Consumer '${service.name}' must not mount ${ENGINE_BROKER_DOCKER_SOCKET_PATH}; use the engine broker socket or typed runtime APIs`,
                })
            }
            if (!hasBrokerSocketVolume(service)) {
                violations.push({
                    code: 'missing_broker_socket_volume',
                    service: service.name,
                    message: `Consumer '${service.name}' must mount volume '${ENGINE_BROKER_VOLUME}' at '${ENGINE_BROKER_RUN_DIR}'`,
                })
            }
            if (!hasBrokerSocketEnv(service)) {
                violations.push({
                    code: 'missing_broker_socket_env',
                    service: service.name,
                    message: `Consumer '${service.name}' must set ${ENGINE_BROKER_SOCKET_ENV}=${ENGINE_BROKER_SOCKET_PATH}`,
                })
            }
            consumers.push({
                service: service.name,
                role,
                socketPath: ENGINE_BROKER_SOCKET_PATH,
                volume: ENGINE_BROKER_VOLUME,
            })
            continue
        }

        if (classified.role === 'node-agent') {
            if (hostSocket) {
                violations.push({
                    code: 'unknown_service_socket_mount',
                    service: service.name,
                    message: `Only the dedicated engine-broker service may mount ${ENGINE_BROKER_DOCKER_SOCKET_PATH}; node-agent '${service.name}' must not`,
                })
            }
            const brokersIt = service.brokers === true
            if (nodeAgent === null) {
                nodeAgent = { service: service.name, brokers: brokersIt }
            }
            if (brokersIt) {
                if (!hasBrokerSocketVolume(service)) {
                    violations.push({
                        code: 'missing_broker_socket_volume',
                        service: service.name,
                        message: `Brokering node-agent '${service.name}' must mount volume '${ENGINE_BROKER_VOLUME}' at '${ENGINE_BROKER_RUN_DIR}'`,
                    })
                }
                if (!hasBrokerSocketEnv(service)) {
                    violations.push({
                        code: 'missing_broker_socket_env',
                        service: service.name,
                        message: `Brokering node-agent '${service.name}' must set ${ENGINE_BROKER_SOCKET_ENV}=${ENGINE_BROKER_SOCKET_PATH}`,
                    })
                }
            } else if (hasAnyBrokerSocketWiring(service)) {
                violations.push({
                    code: 'unexpected_broker_socket_mount',
                    service: service.name,
                    message: `node-agent '${service.name}' must only mount the broker socket when it itself brokers`,
                })
            }
            continue
        }

        if (hostSocket) {
            violations.push({
                code: 'unknown_service_socket_mount',
                service: service.name,
                message: `Service '${service.name}' is not the dedicated engine-broker and must not mount ${ENGINE_BROKER_DOCKER_SOCKET_PATH}`,
            })
        }
    }

    if (brokers.length === 0) {
        violations.push({
            code: 'missing_engine_broker_service',
            message: `No dedicated '${ENGINE_BROKER_SERVICE_NAME}' service is present to own ${ENGINE_BROKER_DOCKER_SOCKET_PATH}`,
        })
    } else if (brokers.length > 1) {
        violations.push({
            code: 'multiple_engine_broker_services',
            services: brokers,
            message: `Only one dedicated engine-broker service may mount ${ENGINE_BROKER_DOCKER_SOCKET_PATH}`,
        })
    }

    if (violations.length > 0) return { ok: false, violations }
    const broker = brokers[0]
    if (broker === undefined) {
        return {
            ok: false,
            violations: [
                {
                    code: 'missing_engine_broker_service',
                    message: `No dedicated '${ENGINE_BROKER_SERVICE_NAME}' service is present`,
                },
            ],
        }
    }
    return {
        ok: true,
        plan: {
            broker: {
                service: broker,
                socketPath: ENGINE_BROKER_SOCKET_PATH,
                volume: ENGINE_BROKER_VOLUME,
            },
            consumers,
            nodeAgent,
            allowedDockerSocketMounts: brokers,
        },
    }
}
