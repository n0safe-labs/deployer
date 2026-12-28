/* eslint-disable turbo/no-undeclared-env-vars -- this helper builds a real child-process environment; these are runtime inputs, not build inputs */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { Effect } from 'effect'

import { agentLink, createMeshClient } from '@deployer/mesh-client'
import { type nodeAgentContract } from '@deployer/node-agent-contracts'

import {
    startDockerApiFixture,
    type DockerApiFixture,
} from './docker-api-fixture'

import type { ContractRouterClient } from '@orpc/contract'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const NODE_AGENT_DIR = join(REPO_ROOT, 'apps/api/tier/node-agent')
const START_TIMEOUT_MS = 30_000
const ADMIN_ATTEMPT_TIMEOUT_MS = 2_000
const STOP_GRACE_MS = 5_000
const KILL_GRACE_MS = 2_000
const LOG_LIMIT = 64 * 1024

type NodeAgentRouterClient = ContractRouterClient<typeof nodeAgentContract>
export type NodeAgentClient = ReturnType<
    typeof createMeshClient<NodeAgentRouterClient>
>

export type E2eAgent = {
    readonly child: ChildProcess
    readonly root: string
    readonly dataDir: string
    readonly secretsDir: string
    readonly projectionPath: string
    readonly sockets: {
        readonly agent: string
        readonly admin: string
        readonly runtime: string
    }
    readonly stop: () => Promise<void>
    readonly logs: () => string
}

/** Poll a predicate; deterministic timeout and a message that names the wait. */
export async function waitFor(
    predicate: () => boolean | Promise<boolean>,
    timeoutMs: number,
    message: string,
    intervalMs = 25
): Promise<void> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
        if (await predicate()) return
        if (Date.now() >= deadline) {
            throw new Error(
                `${message} (timed out after ${String(timeoutMs)}ms)`
            )
        }
        await new Promise<void>((resolvePromise) => {
            setTimeout(resolvePromise, intervalMs)
        })
    }
}

const sanitizedEnv = (): NodeJS.ProcessEnv => {
    // A host shell may have a real agent, mesh or projection configured. The
    // child must see only the temp paths this helper sets.
    const env: NodeJS.ProcessEnv = { ...process.env }
    for (const key of Object.keys(env)) {
        if (
            key.startsWith('NODE_AGENT_') ||
            key.startsWith('MESH_') ||
            key.startsWith('NODE_CONFIG_') ||
            key.startsWith('NODE_LOCAL_DB_')
        ) {
            Reflect.deleteProperty(env, key)
        }
    }
    env.NODE_ENV = 'test'
    return env
}

const agentEnv = (paths: {
    readonly dataDir: string
    readonly secretsDir: string
    readonly sockets: E2eAgent['sockets']
    readonly dockerSocket: string
}): NodeJS.ProcessEnv => ({
    ...sanitizedEnv(),
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'test',
    NODE_AGENT_DATA_DIR: paths.dataDir,
    NODE_AGENT_SECRETS_DIR: paths.secretsDir,
    NODE_AGENT_SOCKET: paths.sockets.agent,
    NODE_AGENT_ADMIN_SOCKET: paths.sockets.admin,
    NODE_AGENT_RUNTIME_ENABLED: 'true',
    NODE_AGENT_RUNTIME_SOCKET: paths.sockets.runtime,
    // The socket-files port treats chown as fatal. Own the sockets as this
    // process, exactly as a non-root deployment does.
    NODE_AGENT_SOCKET_UID: String(process.getuid?.() ?? 0),
    NODE_AGENT_SOCKET_GID: String(process.getgid?.() ?? 0),
    NODE_AGENT_BIND_ADDRESS: '127.0.0.1',
    NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
    NODE_AGENT_DOCKER_SOCKET: paths.dockerSocket,
    NODE_AGENT_DRAIN_TIMEOUT_MS: '200',
    MESH_ADVERTISE_URL: 'ws://127.0.0.1:3106/mesh/ws',
    // Owner fixture replicas advertise loopback ws://127.0.0.1; the agent's
    // ReplicaLinks/serviceLink grant guard must admit loopback.
    MESH_SWARM_CIDR: '127.0.0.0/8',
    MESH_AGENT_DATAPLANE: 'observe',
    MESH_WIREGUARD_ENABLED: 'false',
    MESH_GOSSIP_INTERVAL_MS: '1000',
    MESH_DOORS_INTERVAL_MS: '1000',
    MESH_WIREGUARD_INTERVAL_MS: '1000',
    MESH_EVICTION_INTERVAL_MS: '1000',
})

const waitForExit = (
    child: ChildProcess,
    timeoutMs: number
): Promise<boolean> => {
    const hasExited = (): boolean =>
        child.exitCode !== null || child.signalCode !== null
    if (hasExited()) {
        return Promise.resolve(true)
    }
    return new Promise((resolvePromise) => {
        const onExit = (): void => {
            clearTimeout(timer)
            resolvePromise(true)
        }
        child.once('exit', onExit)
        const timer = setTimeout(() => {
            child.off('exit', onExit)
            resolvePromise(false)
        }, timeoutMs)
        // Close the tiny race between the first check and attaching the listener.
        if (hasExited()) onExit()
    })
}

/**
 * Ask the admin door for `node.state`, bounded per attempt.
 *
 * The socket file exists as soon as the listener binds, but a connect can still
 * race the server's first read. A failed or slow attempt is retried by the
 * caller; the link is always closed so a half-open pool cannot outlive a retry.
 */
const adminAnswers = async (socketPath: string): Promise<boolean> => {
    const link = agentLink(socketPath)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        const client = createMeshClient<NodeAgentRouterClient>(link)
        return await Promise.race([
            Effect.runPromise(client.node.state({})).then(
                () => true,
                () => false
            ),
            new Promise<boolean>((resolvePromise) => {
                timer = setTimeout(() => {
                    resolvePromise(false)
                }, ADMIN_ATTEMPT_TIMEOUT_MS)
            }),
        ])
    } catch {
        return false
    } finally {
        if (timer !== undefined) clearTimeout(timer)
        await link.closeAll().catch(() => undefined)
    }
}

/**
 * Start the real node-agent entrypoint as its own process.
 *
 * `cwd` is the agent app on purpose: Bun reads that app's tsconfig, which
 * carries the legacy decorator settings Nest's metadata needs. The Docker
 * fixture is a real Unix-socket HTTP server with empty responses; nothing
 * else about the agent is faked.
 */
export async function startAgent(): Promise<E2eAgent> {
    const root = mkdtempSync(join(tmpdir(), 'e2e-rt-'))
    const dataDir = join(root, 'data')
    const secretsDir = join(root, 'secrets')
    const sockets = {
        agent: join(root, 'agent.sock'),
        admin: join(root, 'admin.sock'),
        runtime: join(root, 'runtime.sock'),
    }
    const dockerSocket = join(root, 'docker.sock')

    let fixture: DockerApiFixture | undefined
    let child: ChildProcess | undefined
    let log = ''
    let stopping: Promise<void> | null = null

    const appendLog = (chunk: string): void => {
        log += chunk
        if (log.length > LOG_LIMIT) log = log.slice(-LOG_LIMIT)
    }

    const stop = (): Promise<void> => {
        stopping ??= (async () => {
            if (child !== undefined) {
                if (child.exitCode === null && child.signalCode === null) {
                    child.kill('SIGTERM')
                    const exited = await waitForExit(child, STOP_GRACE_MS)
                    if (!exited) {
                        child.kill('SIGKILL')
                        await waitForExit(child, KILL_GRACE_MS)
                    }
                }
            }
            await fixture?.stop().catch(() => undefined)
            rmSync(root, { recursive: true, force: true })
        })()
        return stopping
    }

    try {
        fixture = await startDockerApiFixture({ socketPath: dockerSocket })
        const runningChild = spawn('bun', ['--bun', 'src/main.ts'], {
            cwd: NODE_AGENT_DIR,
            env: agentEnv({ dataDir, secretsDir, sockets, dockerSocket }),
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        child = runningChild

        runningChild.stdout.setEncoding('utf8')
        runningChild.stderr.setEncoding('utf8')
        runningChild.stdout.on('data', (chunk: string) => {
            appendLog(`[stdout] ${chunk}`)
        })
        runningChild.stderr.on('data', (chunk: string) => {
            appendLog(`[stderr] ${chunk}`)
        })

        let spawnError: Error | undefined
        let exited = false
        runningChild.once('error', (error) => {
            spawnError = error
        })
        runningChild.once('exit', () => {
            exited = true
        })

        await waitFor(
            () => {
                if (spawnError !== undefined) throw spawnError
                if (exited) {
                    throw new Error(
                        'node-agent exited before binding its sockets'
                    )
                }
                return (
                    existsSync(sockets.agent) &&
                    existsSync(sockets.admin) &&
                    existsSync(sockets.runtime)
                )
            },
            START_TIMEOUT_MS,
            'node-agent did not bind its Unix sockets'
        )

        // A bound Unix socket is not yet an answering server: wait for the
        // first real admin round-trip before handing the agent to a spec.
        await waitFor(
            async () => {
                if (spawnError !== undefined) throw spawnError
                if (exited) {
                    throw new Error(
                        'node-agent exited before answering the admin door'
                    )
                }
                return adminAnswers(sockets.admin)
            },
            START_TIMEOUT_MS,
            'node-agent admin door did not answer node.state'
        )

        return {
            child: runningChild,
            root,
            dataDir,
            secretsDir,
            projectionPath: join(secretsDir, 'node-secrets.json'),
            sockets,
            stop,
            logs: () => log,
        }
    } catch (error) {
        await stop().catch(() => undefined)
        throw new Error(
            `Could not start the node-agent: ${
                error instanceof Error ? error.message : String(error)
            }\n${log}`,
            { cause: error }
        )
    }
}

/**
 * Run one admin-door call and close its pooled link afterwards. A test that
 * fails mid-call must not leave a socket pool behind.
 */
export async function runAdmin<A>(
    agent: E2eAgent,
    run: (client: NodeAgentClient) => Promise<A>
): Promise<A> {
    const link = agentLink(agent.sockets.admin)
    try {
        return await run(createMeshClient<NodeAgentRouterClient>(link))
    } finally {
        await link.closeAll().catch(() => undefined)
    }
}

/** An admin client for a caller that keeps it open until the agent stops. */
export function adminFor(agent: E2eAgent): NodeAgentClient {
    return createMeshClient<NodeAgentRouterClient>(
        agentLink(agent.sockets.admin)
    )
}
