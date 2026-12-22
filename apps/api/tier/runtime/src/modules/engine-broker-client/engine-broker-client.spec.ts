import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { EngineBrokerClient } from './engine-broker-client'
import {
    ENGINE_BROKER_CLIENT_MANUAL_PATH,
    ENGINE_BROKER_CLIENT_SOCKET_ENV,
    EngineBrokerClientError,
} from './engine-broker-client.errors'

import type { ClientContext, ClientLink } from '@orpc/client'


const DIGEST = `registry.example/app@sha256:${'a'.repeat(64)}`

type Call = {
    readonly path: readonly string[]
    readonly input: unknown
}

function makeLink(options: {
    readonly respond: (input: unknown) => unknown
}) {
    const calls: Call[] = []
    let closes = 0
    const link = {
        call: async (path: readonly string[], input: unknown) => {
            calls.push({ path: [...path], input })
            if (path[0] === 'engineBroker' && path[1] === 'execute') {
                return await options.respond(input)
            }
            throw new Error(`unexpected path ${path.join('.')}`)
        },
        closeAll: () => {
            closes += 1
            return Promise.resolve()
        },
    }
    return {
        link: link as unknown as ClientLink<ClientContext>,
        calls,
        closes: () => closes,
    }
}

const containerSummary = {
    id: 'container-1',
    running: true,
    labels: { 'deployer.service': 'web' },
    networks: ['deployer-overlay'],
    networkAddresses: { 'deployer-overlay': ['10.0.0.2'] },
    publishedPorts: [],
    health: 'none',
    healthcheckCommand: null,
    healthLog: null,
} as const

const inspectSuccess = {
    ok: true as const,
    capability: 'containers.read' as const,
    verb: 'inspectContainer' as const,
    result: { container: containerSummary },
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const failure = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.flip(effect))

describe('EngineBrokerClient', () => {
    it('dials the configured socket, sends the strict capability request, validates the response and closes the link', async () => {
        const fake = makeLink({ respond: () => inspectSuccess })
        const socketPaths: string[] = []
        const client = new EngineBrokerClient.live({
            socketPath: () => '/run/deployer-engine-broker/engine-broker.sock',
            link: (socketPath) => {
                socketPaths.push(socketPath)
                return fake.link
            },
        })

        const result = await run(client.inspectContainer({ name: 'web-1' }))

        expect(result).toEqual({ container: containerSummary })
        expect(socketPaths).toEqual([
            '/run/deployer-engine-broker/engine-broker.sock',
        ])
        expect(fake.calls).toHaveLength(1)
        expect(fake.calls[0]?.path).toEqual(['engineBroker', 'execute'])
        expect(fake.calls[0]?.input).toEqual({
            capability: 'containers.read',
            verb: 'inspectContainer',
            name: 'web-1',
        })
        expect(fake.closes()).toBe(1)
    })

    it('reads the broker socket path from NODE_AGENT_ENGINE_BROKER_SOCKET', async () => {
        const fake = makeLink({ respond: () => inspectSuccess })
        const socketPaths: string[] = []
        const client = new EngineBrokerClient.live({
            env: {
                [ENGINE_BROKER_CLIENT_SOCKET_ENV]:
                    '/run/custom-engine-broker.sock',
            },
            link: (socketPath) => {
                socketPaths.push(socketPath)
                return fake.link
            },
        })
        await expect(
            run(client.inspectContainer({ name: 'web-1' }))
        ).resolves.toEqual({ container: containerSummary })
        expect(socketPaths).toEqual(['/run/custom-engine-broker.sock'])
    })

    it('refuses with a typed not-configured error when no broker socket is configured and never falls back to docker.sock', async () => {
        const fake = makeLink({ respond: () => inspectSuccess })
        const client = new EngineBrokerClient.live({
            env: {
                DOCKER_HOST: 'unix:///var/run/docker.sock',
                NODE_AGENT_DOCKER_SOCKET: '/var/run/docker.sock',
            },
            link: () => fake.link,
        })

        const error = await failure(client.inspectContainer({ name: 'web-1' }))

        expect(error).toBeInstanceOf(EngineBrokerClientError)
        expect(error).toMatchObject({
            code: 'not_configured',
            dependency: 'engine-broker',
            manualPath: ENGINE_BROKER_CLIENT_MANUAL_PATH,
            retryable: false,
        })
        expect(error.publicMessage()).toContain(
            'NODE_AGENT_ENGINE_BROKER_SOCKET'
        )
        expect(fake.calls).toEqual([])
    })

    it('refuses with a typed unreachable error when the broker socket is missing', async () => {
        const client = new EngineBrokerClient.live({
            socketPath: () => '/does/not/exist/engine-broker.sock',
        })

        const error = await failure(client.inspectContainer({ name: 'web-1' }))

        expect(error).toBeInstanceOf(EngineBrokerClientError)
        expect(error).toMatchObject({
            code: 'unreachable',
            dependency: 'engine-broker',
            manualPath: ENGINE_BROKER_CLIENT_MANUAL_PATH,
            retryable: true,
        })
        expect(error.publicMessage()).toContain(
            '/does/not/exist/engine-broker.sock'
        )
    })

    it('propagates broker typed refusals with the broker code, dependency and manual path', async () => {
        const fake = makeLink({
            respond: () => ({
                ok: false,
                code: 'capability_denied',
                dependency: 'engine-broker-grant',
                manualPath:
                    'Operator → Engine broker → grants (grant the caller capability)',
                message:
                    "Caller 'runtime' is not granted capability 'containers.read'",
                retryable: false,
            }),
        })
        const client = new EngineBrokerClient.live({
            socketPath: () => '/run/broker.sock',
            link: () => fake.link,
        })

        const error = await failure(client.listContainers())

        expect(error).toBeInstanceOf(EngineBrokerClientError)
        expect(error).toMatchObject({
            code: 'capability_denied',
            dependency: 'engine-broker-grant',
            manualPath:
                'Operator → Engine broker → grants (grant the caller capability)',
            retryable: false,
        })
        expect(error.publicMessage()).toContain('containers.read')
        expect(fake.closes()).toBe(1)
    })

    it('refuses invalid responses and invalid client requests with typed errors', async () => {
        const invalidResponse = makeLink({
            respond: () => ({
                ok: true,
                capability: 'containers.read',
                verb: 'inspectContainer',
                result: { container: { not: 'a summary' } },
            }),
        })
        const client = new EngineBrokerClient.live({
            socketPath: () => '/run/broker.sock',
            link: () => invalidResponse.link,
        })
        const responseError = await failure(
            client.inspectContainer({ name: 'web-1' })
        )
        expect(responseError).toBeInstanceOf(EngineBrokerClientError)
        expect(responseError).toMatchObject({
            code: 'invalid_response',
            dependency: 'engine-broker',
            retryable: false,
        })

        const invalidRequest = makeLink({ respond: () => inspectSuccess })
        const second = new EngineBrokerClient.live({
            socketPath: () => '/run/broker.sock',
            link: () => invalidRequest.link,
        })
        const requestError = await failure(
            second.inspectContainer({ name: 'bad name; rm -rf /' })
        )
        expect(requestError).toBeInstanceOf(EngineBrokerClientError)
        expect(requestError).toMatchObject({ code: 'invalid_request' })
        expect(invalidRequest.calls).toEqual([])
    })

    it('sends the bounded hardened create request and returns the validated result', async () => {
        const fake = makeLink({
            respond: (input) => {
                expect(input).toEqual({
                    capability: 'containers.lifecycle',
                    verb: 'createContainer',
                    name: 'deployer-web',
                    image: DIGEST,
                    command: ['/app/server'],
                    user: { uid: 1000, gid: 1000 },
                    pidsLimit: 128,
                    memoryBytes: 268_435_456,
                    nanoCpus: 500_000_000,
                })
                return {
                    ok: true,
                    capability: 'containers.lifecycle',
                    verb: 'createContainer',
                    result: { containerId: 'container-1' },
                }
            },
        })
        const client = new EngineBrokerClient.live({
            socketPath: () => '/run/broker.sock',
            link: () => fake.link,
        })
        await expect(
            run(
                client.createContainer({
                    name: 'deployer-web',
                    image: DIGEST,
                    command: ['/app/server'],
                    user: { uid: 1000, gid: 1000 },
                    pidsLimit: 128,
                    memoryBytes: 268_435_456,
                    nanoCpus: 500_000_000,
                })
            )
        ).resolves.toEqual({ containerId: 'container-1' })
    })
})
