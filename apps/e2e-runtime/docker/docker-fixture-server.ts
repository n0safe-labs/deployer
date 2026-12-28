#!/usr/bin/env bun
/**
 * Empty Docker Engine API fixture for the Docker runtime spec.
 *
 * The container has no host Docker socket. This process serves the same real
 * Unix-socket engine fixture the local specs use, while the node-agent,
 * projection writer/reader, secret store, runtime sockets and token verifier
 * stay real.
 */
import { startDockerApiFixture } from '../src/helpers/docker-api-fixture'

const socketPath = process.argv[2] ?? '/tmp/docker.sock'
const fixture = await startDockerApiFixture({ socketPath })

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
process.once('exit', () => {
    void fixture.stop().catch(() => undefined)
})
