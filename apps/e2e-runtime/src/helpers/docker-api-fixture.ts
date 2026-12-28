import { chmodSync, mkdirSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * A real Docker Engine HTTP API on a Unix socket that answers empty lists.
 *
 * This is an ENGINE fixture only. It exists because runtime logs/metrics read
 * Docker, while the agent's boot, mesh wire, projection writer/reader, secret
 * store and workload-token verifier all stay real: never replace those with
 * mocks. The fixture answers exactly the dockerode calls the agent makes for
 * an engine with no containers, services, tasks or networks.
 *
 * `GET /vX.Y/...` is the dockerode wire form; the version prefix is stripped
 * here because the endpoint paths below are the API proper.
 */
export type DockerApiFixture = {
    readonly socketPath: string
    readonly stop: () => Promise<void>
}

export type DockerApiFixtureOptions = {
    /** Use a caller-owned socket path (the agent's temp root). */
    readonly socketPath?: string
}

const VERSION_PREFIX = /^\/v\d+(?:\.\d+)?(?=\/|$)/

const writeJson = (
    response: ServerResponse,
    status: number,
    body: unknown
): void => {
    const payload = JSON.stringify(body)
    response.writeHead(status, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
    })
    response.end(payload)
}

const closeServer = async (server: Server): Promise<void> => {
    if (!server.listening) return
    await new Promise<void>((resolve) => {
        server.close(() => {
            resolve()
        })
        // dockerode keeps connections alive; do not let one hold the fixture open.
        // Bun's node:http follows Node's optional method; guard for runtimes that omit it.
        ;(
            server as { closeAllConnections?: () => void }
        ).closeAllConnections?.()
    })
}

export async function startDockerApiFixture(
    options: DockerApiFixtureOptions = {}
): Promise<DockerApiFixture> {
    const root =
        options.socketPath === undefined
            ? mkdtempSync(join(tmpdir(), 'e2e-docker-'))
            : undefined
    const socketPath =
        options.socketPath ?? join(root ?? tmpdir(), 'docker-api-fixture.sock')

    mkdirSync(dirname(socketPath), { recursive: true })
    rmSync(socketPath, { force: true })

    const server = createServer((request, response) => {
        if (request.method !== 'GET') {
            writeJson(response, 404, { message: 'not found' })
            return
        }

        const path = new URL(request.url ?? '/', 'http://docker').pathname
        const endpoint = path.replace(VERSION_PREFIX, '') || '/'

        switch (endpoint) {
            case '/info':
                writeJson(response, 200, {
                    ID: 'e2e-docker',
                    Name: 'e2e',
                    Swarm: { NodeID: '' },
                })
                return
            case '/version':
                writeJson(response, 200, {
                    Version: '24.0.0',
                    ApiVersion: '1.45',
                })
                return
            case '/containers/json':
            case '/services':
            case '/tasks':
            case '/networks':
                writeJson(response, 200, [])
                return
            default:
                writeJson(response, 404, { message: 'not found' })
        }
    })

    try {
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject)
            server.listen(socketPath, () => {
                server.off('error', reject)
                resolve()
            })
        })
        chmodSync(socketPath, 0o600)
    } catch (error) {
        await closeServer(server)
        if (root !== undefined) rmSync(root, { recursive: true, force: true })
        throw error
    }

    let stopping: Promise<void> | null = null
    const stop = (): Promise<void> => {
        stopping ??= (async () => {
            await closeServer(server)
            if (root !== undefined) {
                rmSync(root, { recursive: true, force: true })
            } else {
                try {
                    unlinkSync(socketPath)
                } catch {
                    // The agent's temp root cleanup removes it with the directory.
                }
            }
        })()
        return stopping
    }

    return { socketPath, stop }
}
