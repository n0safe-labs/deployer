#!/usr/bin/env bun
/* eslint-disable turbo/no-undeclared-env-vars -- the probe runs inside the node-agent container and reads its socket path */
/**
 * In-container probe for the Docker runtime spec.
 *
 * Copied into `/app/apps/api/tier/node-agent/e2e-probe.ts`, so every bare
 * import below resolves from the node-agent workspace's own `node_modules`.
 * It executes exactly one command from the JSON file named by argv[2] and
 * prints one marker line; the host spec parses that line.
 */
import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'

import { Effect } from 'effect'

import { agentLink, createMeshClient } from '@deployer/mesh-client'
import {
    type MeshNodeConfigureInput,
    type nodeAgentContract,
} from '@deployer/node-agent-contracts'

import type { ContractRouterClient } from '@orpc/contract'

type NodeAgentRouterClient = ContractRouterClient<typeof nodeAgentContract>
type NodeAgentClient = ReturnType<
    typeof createMeshClient<NodeAgentRouterClient>
>

type ConfigureCommand = {
    readonly op: 'configure'
    readonly config: MeshNodeConfigureInput
}

type RegisterCommand = {
    readonly op: 'register'
    readonly input: {
        readonly service: string
        readonly replicaId: string
        readonly address: string
        readonly load?: number
        readonly keys?: string[]
        readonly ttlMs?: number
    }
}

type RuntimeGetCommand = {
    readonly op: 'runtime-get'
    readonly socketPath: string
    readonly path: string
    readonly token?: string
}

type ProbeCommand =
    | { readonly op: 'state' }
    | { readonly op: 'resolve'; readonly service: string }
    | ConfigureCommand
    | { readonly op: 'rotate' }
    | { readonly op: 'retire'; readonly generation: number }
    | RegisterCommand
    | RuntimeGetCommand

type RuntimeGetResult = {
    readonly status: number
    readonly body: string
    readonly json: unknown
}

const DEFAULT_ADMIN_SOCKET = '/tmp/admin.sock'
const REQUEST_TIMEOUT_MS = 5_000

let link: ReturnType<typeof agentLink> | undefined

const admin = (): NodeAgentClient => {
    link ??= agentLink(
        process.env.NODE_AGENT_ADMIN_SOCKET ?? DEFAULT_ADMIN_SOCKET
    )
    return createMeshClient<NodeAgentRouterClient>(link)
}

const closeLink = async (): Promise<void> => {
    const active = link
    link = undefined
    await active?.closeAll().catch(() => undefined)
}

const runtimeGet = (command: RuntimeGetCommand): Promise<RuntimeGetResult> =>
    new Promise((resolvePromise, rejectPromise) => {
        const headers: Record<string, string> =
            command.token === undefined
                ? {}
                : { authorization: `Bearer ${command.token}` }
        const request = httpRequest(
            {
                socketPath: command.socketPath,
                method: 'GET',
                path: command.path,
                headers,
            },
            (response) => {
                response.setEncoding('utf8')
                const chunks: string[] = []
                response.on('data', (chunk: string) => {
                    chunks.push(chunk)
                })
                response.on('end', () => {
                    clearTimeout(timer)
                    const body = chunks.join('')
                    let json: unknown
                    try {
                        json = body === '' ? undefined : JSON.parse(body)
                    } catch {
                        json = undefined
                    }
                    resolvePromise({
                        status: response.statusCode ?? 0,
                        body,
                        json,
                    })
                })
                response.on('error', (error: Error) => {
                    clearTimeout(timer)
                    rejectPromise(error)
                })
            }
        )
        const timer = setTimeout(() => {
            request.destroy(
                new Error(
                    `runtime request ${command.path} timed out after ${String(REQUEST_TIMEOUT_MS)}ms`
                )
            )
        }, REQUEST_TIMEOUT_MS)
        request.on('error', (error: Error) => {
            clearTimeout(timer)
            rejectPromise(error)
        })
        request.end()
    })

const run = (command: ProbeCommand): Promise<unknown> => {
    switch (command.op) {
        case 'state':
            return Effect.runPromise(admin().node.state({}))
        case 'resolve':
            return Effect.runPromise(
                admin().directory.resolve({ service: command.service })
            )
        case 'configure':
            return Effect.runPromise(admin().node.configure(command.config))
        case 'rotate':
            return Effect.runPromise(admin().node.rotatePlatformSecret({}))
        case 'retire':
            return Effect.runPromise(
                admin().node.retirePlatformSecret({
                    generation: command.generation,
                })
            )
        case 'register':
            return Effect.runPromise(admin().directory.register(command.input))
        case 'runtime-get':
            return runtimeGet(command)
        default:
            throw new Error('unreachable probe op')
    }
}

try {
    const commandPath = process.argv[2]
    if (commandPath === undefined) {
        throw new Error('usage: e2e-probe.ts <command.json>')
    }
    const command = JSON.parse(
        readFileSync(commandPath, 'utf8')
    ) as ProbeCommand
    const result = await run(command)
    process.stdout.write(`E2E_PROBE_RESULT=${JSON.stringify(result)}\n`, () => {
        void closeLink().finally(() => process.exit(0))
    })
} catch (error) {
    process.stderr.write(
        `E2E probe failed: ${
            error instanceof Error ? error.message : String(error)
        }\n`,
        () => {
            void closeLink().finally(() => process.exit(1))
        }
    )
}
