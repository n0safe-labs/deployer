import { describe, expect, it } from 'vitest'

import {
    ENGINE_BROKER_DOCKER_SOCKET_PATH,
    ENGINE_BROKER_RUN_DIR,
    ENGINE_BROKER_SERVICE_NAME,
    ENGINE_BROKER_SOCKET_ENV,
    ENGINE_BROKER_SOCKET_PATH,
    ENGINE_BROKER_VOLUME,
    planEngineBrokerWiring,
    type EngineBrokerServiceInput,
    type EngineBrokerWiringViolation,
} from './engine-broker-topology'

const dockerMount = {
    type: 'bind',
    source: ENGINE_BROKER_DOCKER_SOCKET_PATH,
    target: ENGINE_BROKER_DOCKER_SOCKET_PATH,
}
const brokerVolumeMount = {
    type: 'volume',
    source: ENGINE_BROKER_VOLUME,
    target: ENGINE_BROKER_RUN_DIR,
}
const brokerEnv = { [ENGINE_BROKER_SOCKET_ENV]: ENGINE_BROKER_SOCKET_PATH }

const broker = (
    overrides: Partial<EngineBrokerServiceInput> = {}
): EngineBrokerServiceInput => ({
    name: ENGINE_BROKER_SERVICE_NAME,
    mounts: [dockerMount, brokerVolumeMount],
    env: brokerEnv,
    ...overrides,
})

const consumer = (
    name: string,
    overrides: Partial<EngineBrokerServiceInput> = {}
): EngineBrokerServiceInput => ({
    name,
    mounts: [brokerVolumeMount],
    env: brokerEnv,
    ...overrides,
})

const nodeAgent = (
    overrides: Partial<EngineBrokerServiceInput> = {}
): EngineBrokerServiceInput => ({
    name: 'node-agent',
    mounts: [],
    env: {},
    ...overrides,
})

const violationCodes = (
    result: ReturnType<typeof planEngineBrokerWiring>
): readonly EngineBrokerWiringViolation['code'][] => {
    if (result.ok) return []
    return result.violations.map((violation) => violation.code)
}

describe('planEngineBrokerWiring', () => {
    it('allows only the dedicated engine-broker to mount the host docker socket and wires consumers to the broker socket', () => {
        const result = planEngineBrokerWiring([
            broker(),
            consumer('runtime'),
            consumer('fleet'),
            consumer('bff'),
            consumer('orchestrator'),
            nodeAgent(),
        ])

        expect(result).toEqual({
            ok: true,
            plan: {
                broker: {
                    service: ENGINE_BROKER_SERVICE_NAME,
                    socketPath: ENGINE_BROKER_SOCKET_PATH,
                    volume: ENGINE_BROKER_VOLUME,
                },
                consumers: [
                    {
                        service: 'runtime',
                        role: 'runtime',
                        socketPath: ENGINE_BROKER_SOCKET_PATH,
                        volume: ENGINE_BROKER_VOLUME,
                    },
                    {
                        service: 'fleet',
                        role: 'fleet',
                        socketPath: ENGINE_BROKER_SOCKET_PATH,
                        volume: ENGINE_BROKER_VOLUME,
                    },
                    {
                        service: 'bff',
                        role: 'bff',
                        socketPath: ENGINE_BROKER_SOCKET_PATH,
                        volume: ENGINE_BROKER_VOLUME,
                    },
                    {
                        service: 'orchestrator',
                        role: 'orchestrator',
                        socketPath: ENGINE_BROKER_SOCKET_PATH,
                        volume: ENGINE_BROKER_VOLUME,
                    },
                ],
                nodeAgent: { service: 'node-agent', brokers: false },
                allowedDockerSocketMounts: [ENGINE_BROKER_SERVICE_NAME],
            },
        })
    })

    it('allows node-agent to mount the broker socket only when it itself brokers', () => {
        const allowed = planEngineBrokerWiring([
            broker(),
            nodeAgent({
                brokers: true,
                mounts: [brokerVolumeMount],
                env: brokerEnv,
            }),
        ])
        expect(allowed.ok).toBe(true)
        if (allowed.ok) {
            expect(allowed.plan.nodeAgent).toEqual({
                service: 'node-agent',
                brokers: true,
            })
        }

        const unexpected = planEngineBrokerWiring([
            broker(),
            nodeAgent({
                brokers: false,
                mounts: [brokerVolumeMount],
                env: brokerEnv,
            }),
        ])
        expect(unexpected.ok).toBe(false)
        expect(violationCodes(unexpected)).toContain(
            'unexpected_broker_socket_mount'
        )
    })

    it('flags consumers that still mount the host docker socket', () => {
        const result = planEngineBrokerWiring([
            broker(),
            consumer('runtime', {
                mounts: [brokerVolumeMount, dockerMount],
            }),
            consumer('fleet'),
        ])
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.violations).toContainEqual(
            expect.objectContaining({
                code: 'consumer_host_socket_mount',
                service: 'runtime',
                role: 'runtime',
            })
        )
    })

    it('flags any unknown or node-agent service mounting the host docker socket', () => {
        const result = planEngineBrokerWiring([
            broker(),
            consumer('runtime'),
            {
                name: 'random-sidecar',
                mounts: [dockerMount],
                env: {},
            },
            nodeAgent({
                mounts: [dockerMount],
                env: {},
            }),
        ])
        expect(result.ok).toBe(false)
        if (result.ok) return
        const unknown = result.violations.filter(
            (violation) => violation.code === 'unknown_service_socket_mount'
        )
        expect(unknown.map((violation) => violation.service).sort()).toEqual([
            'node-agent',
            'random-sidecar',
        ])
    })

    it('flags consumers missing the broker socket volume or environment', () => {
        const noVolume = planEngineBrokerWiring([
            broker(),
            consumer('runtime', { mounts: [] }),
        ])
        expect(noVolume.ok).toBe(false)
        expect(violationCodes(noVolume)).toContain(
            'missing_broker_socket_volume'
        )

        const noEnv = planEngineBrokerWiring([
            broker(),
            consumer('fleet', { env: {} }),
        ])
        expect(noEnv.ok).toBe(false)
        expect(violationCodes(noEnv)).toContain('missing_broker_socket_env')

        const wrongEnv = planEngineBrokerWiring([
            broker(),
            consumer('bff', {
                env: { [ENGINE_BROKER_SOCKET_ENV]: '/run/wrong.sock' },
            }),
        ])
        expect(wrongEnv.ok).toBe(false)
        expect(violationCodes(wrongEnv)).toContain('missing_broker_socket_env')
    })

    it('requires broker socket volume and env on the broker and on a brokering node-agent', () => {
        const brokerMissing = planEngineBrokerWiring([
            broker({ mounts: [dockerMount], env: {} }),
            consumer('runtime'),
        ])
        expect(brokerMissing.ok).toBe(false)
        expect(violationCodes(brokerMissing)).toEqual(
            expect.arrayContaining([
                'missing_broker_socket_volume',
                'missing_broker_socket_env',
            ])
        )

        const nodeAgentMissing = planEngineBrokerWiring([
            broker(),
            nodeAgent({ brokers: true }),
        ])
        expect(nodeAgentMissing.ok).toBe(false)
        expect(violationCodes(nodeAgentMissing)).toEqual(
            expect.arrayContaining([
                'missing_broker_socket_volume',
                'missing_broker_socket_env',
            ])
        )
    })

    it('requires exactly one dedicated broker that mounts the host docker socket', () => {
        const noBroker = planEngineBrokerWiring([consumer('runtime')])
        expect(noBroker.ok).toBe(false)
        expect(violationCodes(noBroker)).toContain(
            'missing_engine_broker_service'
        )

        const missingDocker = planEngineBrokerWiring([
            broker({ mounts: [brokerVolumeMount] }),
            consumer('runtime'),
        ])
        expect(missingDocker.ok).toBe(false)
        expect(violationCodes(missingDocker)).toContain(
            'missing_broker_docker_socket'
        )

        const multiple = planEngineBrokerWiring([
            broker(),
            broker({ name: 'svc-engine-broker' }),
            consumer('runtime'),
        ])
        expect(multiple.ok).toBe(false)
        expect(violationCodes(multiple)).toContain(
            'multiple_engine_broker_services'
        )
    })
})
