/* eslint-disable turbo/no-undeclared-env-vars -- the image override is a runtime input of this helper */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { type MeshNodeConfigureInput } from '@deployer/node-agent-contracts'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const PROBE_SOURCE = join(REPO_ROOT, 'apps/e2e-runtime/docker/probe.ts')
const OWNER_FIXTURE_SOURCE = join(
    REPO_ROOT,
    'apps/e2e-runtime/src/helpers/owner-fixture.ts'
)
const OWNER_FIXTURE_SERVER_SOURCE = join(
    REPO_ROOT,
    'apps/e2e-runtime/src/helpers/owner-fixture-server.ts'
)
const PROJECTION_MODULE =
    '/app/apps/api/tier/node-agent/src/local/projection/node-secrets-projection.ts'
const CONTAINER_PROBE = '/app/apps/api/tier/node-agent/e2e-probe.ts'
const CONTAINER_OWNER_FIXTURE = '/app/apps/api/tier/node-agent/owner-fixture.ts'
const CONTAINER_OWNER_SERVER =
    '/app/apps/api/tier/node-agent/owner-fixture-server.ts'
const CONTAINER_WORKDIR = '/app/apps/api/tier/node-agent'
const CONTAINER_PROJECTION = '/state/secrets/node-secrets.json'
const DEFAULT_IMAGE = 'deployer-svc-node-agent:dev'
// Container-local, not /state: macOS Docker bind mounts reject chmod on a
// unix socket, which the fixture does before serving the engine API.
const DOCKER_FIXTURE_SOCKET = '/tmp/docker.sock'
const DOCKER_FIXTURE_SCRIPT =
    '/e2e/apps/e2e-runtime/docker/docker-fixture-server.ts'
const CONTAINER_START = [
    `bun --bun ${DOCKER_FIXTURE_SCRIPT} ${DOCKER_FIXTURE_SOCKET} &`,
    `while [ ! -S ${DOCKER_FIXTURE_SOCKET} ]; do sleep 1; done;`,
    'exec bun --bun src/main.ts',
].join(' ')
const READY_TIMEOUT_MS = 30_000
const CONFORMANCE_TIMEOUT_MS = 90_000
const DOCKER_TIMEOUT_MS = 60_000

const BUILD_IMAGE_COMMAND =
    'docker build -f infra/docker/builder/app/Dockerfile.app.dev --build-arg APP=@deployer/svc-node-agent --build-arg APP_SRC_DIR=api/tier/node-agent --build-arg APP_DEPS_MODE=baked -t deployer-svc-node-agent:dev .'

type DockerCommandResult = {
    readonly status: number | null
    readonly signal: NodeJS.Signals | null
    readonly stdout: string
    readonly stderr: string
    readonly timedOut: boolean
}

type ExecOptions = {
    readonly workdir?: string
    readonly timeoutMs?: number
}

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

export type ProbeCommand =
    | { readonly op: 'state' }
    | { readonly op: 'resolve'; readonly service: string }
    | ConfigureCommand
    | { readonly op: 'rotate' }
    | { readonly op: 'retire'; readonly generation: number }
    | RegisterCommand
    | RuntimeGetCommand

export type DockerAgent = {
    readonly container: string
    readonly image: string
    readonly root: string
    readonly execInContainer: (
        command: readonly string[],
        options?: ExecOptions
    ) => DockerCommandResult
    readonly readProjection: () => string
    readonly modeOf: (path: string) => string
    readonly runProbe: <T>(command: ProbeCommand) => T
    readonly runConformance: (
        token: string,
        tokenNoLogs: string
    ) => Promise<DockerCommandResult>
    readonly logs: () => string
    readonly stop: () => Promise<void>
}

const runDocker = (
    args: readonly string[],
    timeoutMs = DOCKER_TIMEOUT_MS
): DockerCommandResult => {
    const result = spawnSync('docker', [...args], {
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
    })
    const error = result.error
    return {
        status: result.status,
        signal: result.signal,
        stdout: result.stdout,
        stderr: result.stderr || (error?.message ?? ''),
        timedOut:
            error !== undefined &&
            'code' in error &&
            error.code === 'ETIMEDOUT',
    }
}

const assertImage = (image: string): void => {
    const inspected = runDocker(['image', 'inspect', image], 30_000)
    if (inspected.status !== 0) {
        throw new Error(
            `node-agent image "${image}" is not available.\n` +
                `Build it from the product root:\n  ${BUILD_IMAGE_COMMAND}\n` +
                `Override the tag with E2E_RUNTIME_NODE_AGENT_IMAGE=<tag>.`
        )
    }

    const moduleCheck = runDocker(
        [
            'run',
            '--rm',
            '--entrypoint',
            'sh',
            image,
            '-c',
            `test -f ${PROJECTION_MODULE}`,
        ],
        DOCKER_TIMEOUT_MS
    )
    if (moduleCheck.status !== 0) {
        throw new Error(
            `node-agent image "${image}" does not contain ${PROJECTION_MODULE}; ` +
                `it predates the projection writer and cannot be used by this spec.\n` +
                `Rebuild it from the product root:\n  ${BUILD_IMAGE_COMMAND}\n` +
                `Override the tag with E2E_RUNTIME_NODE_AGENT_IMAGE=<tag>.`
        )
    }
}

const containerEnv = (): Record<string, string> => ({
    NODE_ENV: 'development',
    NODE_AGENT_DATA_DIR: '/state/data',
    NODE_AGENT_SECRETS_DIR: '/state/secrets',
    NODE_AGENT_SOCKET: '/tmp/agent.sock',
    NODE_AGENT_ADMIN_SOCKET: '/tmp/admin.sock',
    NODE_AGENT_DOCKER_SOCKET: DOCKER_FIXTURE_SOCKET,
    NODE_AGENT_RUNTIME_ENABLED: 'true',
    NODE_AGENT_RUNTIME_SOCKET: '/tmp/runtime.sock',
    NODE_AGENT_SOCKET_UID: '0',
    NODE_AGENT_SOCKET_GID: '0',
    NODE_AGENT_BIND_ADDRESS: '127.0.0.1',
    NODE_AGENT_PEER_DOOR_ALLOW_PLAINTEXT: 'true',
    MESH_ADVERTISE_URL: 'ws://127.0.0.1:3106/mesh/ws',
    // Owner fixture replicas advertise loopback ws://127.0.0.1; the agent's
    // ReplicaLinks/serviceLink grant guard must admit loopback.
    MESH_SWARM_CIDR: '127.0.0.0/8',
    MESH_AGENT_DATAPLANE: 'observe',
    MESH_WIREGUARD_ENABLED: 'false',
    MESH_GOSSIP_INTERVAL_MS: '1000',
    MESH_DOORS_INTERVAL_MS: '60000',
    MESH_WIREGUARD_INTERVAL_MS: '60000',
    MESH_EVICTION_INTERVAL_MS: '60000',
    NODE_AGENT_DRAIN_TIMEOUT_MS: '200',
    HOME: '/tmp',
})

const sleep = (ms: number): Promise<void> =>
    new Promise((resolvePromise) => {
        setTimeout(resolvePromise, ms)
    })

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const conformanceCommand = (
    container: string,
    token: string,
    tokenNoLogs: string
): readonly string[] => [
    'exec',
    '-w',
    '/e2e',
    container,
    'bun',
    '--bun',
    '/e2e/scripts/runtime-conformance.ts',
    '--socket',
    '/tmp/runtime.sock',
    '--token',
    token,
    '--token-no-logs',
    tokenNoLogs,
    '--token-no-new-scopes',
    tokenNoLogs,
]

const runConformanceInContainer = (
    container: string,
    token: string,
    tokenNoLogs: string
): Promise<DockerCommandResult> =>
    new Promise((resolvePromise) => {
        let stdout = ''
        let stderr = ''
        let timedOut = false
        let settled = false
        const child: ChildProcess = spawn(
            'docker',
            conformanceCommand(container, token, tokenNoLogs),
            { stdio: ['ignore', 'pipe', 'pipe'] }
        )

        const finish = (
            outcome: Pick<DockerCommandResult, 'status' | 'signal'>
        ): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolvePromise({ ...outcome, stdout, stderr, timedOut })
        }

        const timer = setTimeout(() => {
            timedOut = true
            child.kill('SIGKILL')
            finish({ status: null, signal: 'SIGKILL' })
        }, CONFORMANCE_TIMEOUT_MS)

        child.stdout?.setEncoding('utf8')
        child.stdout?.on('data', (chunk: string) => {
            stdout += chunk
        })
        child.stderr?.setEncoding('utf8')
        child.stderr?.on('data', (chunk: string) => {
            stderr += chunk
        })
        child.once('error', (error) => {
            stderr += `\n${messageOf(error)}`
            finish({ status: null, signal: null })
        })
        child.once('close', (status, signal) => {
            finish({ status, signal })
        })
    })

/**
 * Start one real node-agent container.
 *
 * The image runs as root so it can own the bind-mounted state root, the repo is
 * mounted read-only for the conformance runner, and the container starts the
 * same empty Docker Engine API fixture the local specs use on
 * `/tmp/docker.sock` before booting the agent (container-local: macOS Docker
 * bind mounts reject chmod on unix sockets). No host engine socket is
 * mounted: only the real container, its sockets, projection, secret store and
 * token verifier are live.
 */
export type DockerStartOptions = {
    readonly ownerSecrets: readonly string[]
}

export async function startDockerAgent(
    options: DockerStartOptions
): Promise<DockerAgent> {
    if (options.ownerSecrets.length === 0) {
        throw new Error(
            'startDockerAgent requires at least one owner secret for the in-container owner fixture'
        )
    }
    const image = process.env.E2E_RUNTIME_NODE_AGENT_IMAGE ?? DEFAULT_IMAGE
    assertImage(image)

    // Use the product tree, not the OS temp dir: Docker Desktop/Colima shares
    // /Users (and CI shares the checkout) but not macOS /var/folders, so a
    // temp root there mounts as an empty container directory.
    const root = mkdtempSync(join(REPO_ROOT, '.e2e-runtime-docker-'))
    const container = `e2e-rt-${String(process.pid)}-${Date.now().toString(36)}`
    const commandPath = join(root, 'probe-cmd.json')

    let stopping: Promise<void> | null = null
    const stop = (): Promise<void> => {
        stopping ??= Promise.resolve().then(() => {
            runDocker(['rm', '-f', container], 30_000)
            try {
                rmSync(root, { recursive: true, force: true })
            } catch {
                // The container's root-owned files may be undeletable on some
                // Docker Desktop bind-mount implementations; the container is
                // gone, so a stale temp directory is the only residue.
            }
        })
        return stopping
    }

    const logs = (): string => {
        const result = runDocker(['logs', '--tail', '200', container], 30_000)
        return `${result.stdout}${result.stderr}`
    }

    const execInContainer = (
        command: readonly string[],
        options: ExecOptions = {}
    ): DockerCommandResult => {
        const args = ['exec']
        if (options.workdir !== undefined) {
            args.push('-w', options.workdir)
        }
        args.push(container, ...command)
        return runDocker(args, options.timeoutMs ?? 30_000)
    }

    const readProjection = (): string => {
        const result = execInContainer(['cat', CONTAINER_PROJECTION])
        if (result.status !== 0) {
            throw new Error(
                `could not read ${CONTAINER_PROJECTION} in ${container}: ${result.stderr}`
            )
        }
        return result.stdout
    }

    const modeOf = (path: string): string => {
        const result = execInContainer(['stat', '-c', '%a', path])
        if (result.status !== 0) {
            throw new Error(
                `could not stat ${path} in ${container}: ${result.stderr}`
            )
        }
        return result.stdout.trim()
    }

    const runProbe = <T>(command: ProbeCommand): T => {
        writeFileSync(commandPath, JSON.stringify(command))
        const copiedCommand = runDocker([
            'cp',
            commandPath,
            `${container}:/tmp/probe-cmd.json`,
        ])
        if (copiedCommand.status !== 0) {
            throw new Error(
                `docker cp probe command failed: ${copiedCommand.stderr}`
            )
        }
        const result = execInContainer(
            ['bun', '--bun', 'e2e-probe.ts', '/tmp/probe-cmd.json'],
            { workdir: CONTAINER_WORKDIR, timeoutMs: 30_000 }
        )
        const marker = result.stdout
            .split(/\r?\n/)
            .find((line) => line.startsWith('E2E_PROBE_RESULT='))
        if (result.status !== 0 || marker === undefined) {
            throw new Error(
                `probe "${command.op}" failed: status=${String(result.status)} timedOut=${String(result.timedOut)}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
            )
        }
        return JSON.parse(marker.slice('E2E_PROBE_RESULT='.length)) as T
    }

    try {
        const started = runDocker([
            'run',
            '-d',
            '--name',
            container,
            '--user',
            '0:0',
            '--entrypoint',
            'sh',
            '-v',
            `${root}:/state`,
            '-v',
            `${REPO_ROOT}:/e2e:ro`,
            ...Object.entries(containerEnv()).flatMap(([key, value]) => [
                '-e',
                `${key}=${value}`,
            ]),
            image,
            '-c',
            CONTAINER_START,
        ])
        if (started.status !== 0 || started.stdout.trim() === '') {
            throw new Error(
                `docker run failed: status=${String(started.status)}\n${started.stderr}`
            )
        }

        const copied = runDocker([
            'cp',
            PROBE_SOURCE,
            `${container}:${CONTAINER_PROBE}`,
        ])
        if (copied.status !== 0) {
            throw new Error(`docker cp probe failed: ${copied.stderr}`)
        }

        for (const [source, target] of [
            [OWNER_FIXTURE_SOURCE, CONTAINER_OWNER_FIXTURE],
            [OWNER_FIXTURE_SERVER_SOURCE, CONTAINER_OWNER_SERVER],
        ] as const) {
            const copyOwner = runDocker([
                'cp',
                source,
                `${container}:${target}`,
            ])
            if (copyOwner.status !== 0) {
                throw new Error(
                    `docker cp owner fixture ${target} failed: ${copyOwner.stderr}`
                )
            }
        }

        const deadline = Date.now() + READY_TIMEOUT_MS
        let lastProbeError = 'no probe attempted'
        for (;;) {
            const running = runDocker(
                ['inspect', '-f', '{{.State.Running}}', container],
                15_000
            )
            if (running.status !== 0 || running.stdout.trim() !== 'true') {
                throw new Error(
                    `container stopped before becoming ready\n${logs()}`
                )
            }

            const socketsReady = [
                '/tmp/agent.sock',
                '/tmp/admin.sock',
                '/tmp/runtime.sock',
            ].every(
                (socket) => execInContainer(['test', '-S', socket]).status === 0
            )

            if (socketsReady) {
                try {
                    runProbe({ op: 'state' })
                    break
                } catch (error) {
                    lastProbeError = messageOf(error)
                }
            }

            if (Date.now() >= deadline) {
                throw new Error(
                    `node-agent did not answer the admin door within ${String(READY_TIMEOUT_MS)}ms; ` +
                        `last probe error: ${lastProbeError}\n${logs()}`
                )
            }
            await sleep(250)
        }

        const ownerStarted = runDocker([
            'exec',
            '-d',
            '-w',
            CONTAINER_WORKDIR,
            '-e',
            `E2E_OWNER_SECRETS=${options.ownerSecrets.join(',')}`,
            container,
            'bun',
            '--bun',
            CONTAINER_OWNER_SERVER,
            '/tmp/agent.sock',
        ])
        if (ownerStarted.status !== 0) {
            throw new Error(
                `could not start owner fixture in ${container}: status=${String(ownerStarted.status)}\n${ownerStarted.stderr}`
            )
        }

        const ownerDeadline = Date.now() + READY_TIMEOUT_MS
        let lastOwnerError = 'no owner resolve attempted'
        for (;;) {
            try {
                runProbe({ op: 'resolve', service: 'project' })
                runProbe({ op: 'resolve', service: 'runtime' })
                break
            } catch (error) {
                lastOwnerError = messageOf(error)
            }
            if (Date.now() >= ownerDeadline) {
                throw new Error(
                    `owner fixture services did not resolve within ${String(READY_TIMEOUT_MS)}ms; ` +
                        `last resolve error: ${lastOwnerError}\n${logs()}`
                )
            }
            await sleep(250)
        }

        return {
            container,
            image,
            root,
            execInContainer,
            readProjection,
            modeOf,
            runProbe,
            runConformance: (token, tokenNoLogs) =>
                runConformanceInContainer(container, token, tokenNoLogs),
            logs,
            stop,
        }
    } catch (error) {
        const captured = logs()
        await stop().catch(() => undefined)
        throw new Error(
            `Could not start the node-agent container: ${messageOf(error)}\n${captured}`,
            { cause: error }
        )
    }
}
