#!/usr/bin/env bun
/* eslint-disable turbo/no-undeclared-env-vars -- the in-container launcher reads E2E_OWNER_SECRETS from its exec environment */
/**
 * In-container launcher for the real project/runtime owner fixture replicas.
 *
 * Copied next to owner-fixture.ts inside the node-agent workspace, so every bare
 * import resolves from that workspace's own node_modules. Waits for the agent's
 * local socket, starts both mesh replicas, prints one ready marker line and stays
 * alive until SIGTERM/SIGINT.
 */
import { existsSync } from 'node:fs'

import { startOwnerFixture } from './owner-fixture'

const AGENT_SOCKET_TIMEOUT_MS = 30_000
const AGENT_SOCKET_POLL_MS = 100

const waitForSocket = async (socketPath: string): Promise<void> => {
    const deadline = Date.now() + AGENT_SOCKET_TIMEOUT_MS
    while (!existsSync(socketPath)) {
        if (Date.now() >= deadline) {
            throw new Error(
                `node-agent socket ${socketPath} did not appear within ${String(AGENT_SOCKET_TIMEOUT_MS)}ms`
            )
        }
        await new Promise<void>((resolve) => {
            setTimeout(resolve, AGENT_SOCKET_POLL_MS)
        })
    }
}

try {
    const socketPath = process.argv[2] ?? '/tmp/agent.sock'
    const secrets = (process.env.E2E_OWNER_SECRETS ?? '')
        .split(',')
        .map((secret) => secret.trim())
        .filter((secret) => secret.length > 0)
    if (secrets.length === 0) {
        throw new Error(
            'E2E_OWNER_SECRETS must contain at least one workload token secret'
        )
    }

    await waitForSocket(socketPath)
    const fixture = await startOwnerFixture({
        agentSocketPath: socketPath,
        secrets,
    })
    console.log(
        `OWNER_FIXTURE_READY ${fixture.origins.project} ${fixture.origins.runtime}`
    )

    let stopping = false
    const stop = async (): Promise<void> => {
        if (stopping) return
        stopping = true
        await fixture.stop().catch(() => undefined)
    }

    const shutdown = (): void => {
        void stop().finally(() => {
            process.exit(0)
        })
    }

    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)
} catch (error) {
    console.error(
        `owner fixture failed: ${
            error instanceof Error ? error.message : String(error)
        }`
    )
    process.exit(1)
}
