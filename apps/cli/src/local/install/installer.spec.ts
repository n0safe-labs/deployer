import {
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import type { SetupPreflightCheck } from '@deployer/shared/core/modules/setup/setup-preflight'

import { CliOutput } from '../../runtime/output-errors/cli-output'

import { InstallPreflight, configuredSetupHost } from './install-preflight'
import {
    ensureInstallEnv,
    installEnvValue,
    InstallEnvError,
    pendingInstallSteps,
    readInstallState,
    writeInstallState,
} from './install-state'
import { InstallerService, installSetupWaitMs } from './installer.service'

import type {
    CommandRunnerShape,
    InstallPreflightReport,
} from './install-preflight'
import type { InstallInput, InstallReport } from './installer.service'
import type { InstallHttpObservation } from './installer.service'
import type { CommandResult } from '../../runtime/output-errors/cli-output'
import type { ComposeStackShape } from '../lifecycle/compose-stack'

const directories: string[] = []

afterEach(() => {
    for (const directory of directories.splice(0)) {
        rmSync(directory, { recursive: true, force: true })
    }
})

function temporaryDirectory(): string {
    const directory = mkdtempSync(join(tmpdir(), 'deployer-install-'))
    directories.push(directory)
    return directory
}

function preflightCheck(
    overrides: Partial<SetupPreflightCheck> = {}
): SetupPreflightCheck {
    return {
        id: 'docker',
        label: 'Docker Engine ≥ 24',
        outcome: 'ok',
        detail: 'Docker Engine 27.1.1',
        required: true,
        ...overrides,
    }
}

function preflightReport(
    overrides: Partial<InstallPreflightReport> = {}
): InstallPreflightReport {
    return {
        ready: true,
        checks: [preflightCheck()],
        checkedAt: '2026-01-01T00:00:00.000Z',
        platform: 'linux',
        arch: 'x64',
        alreadyInstalled: false,
        installedBy: null,
        force: false,
        ...overrides,
    }
}

function fakePreflight(report: InstallPreflightReport) {
    return {
        run: vi.fn(() => Effect.succeed(report)),
    }
}

function fakeCompose(
    overrides: {
        readonly up?: () => Effect.Effect<{
            project: string
            services: string[]
            output: string
        }>
        readonly config?: () => Effect.Effect<string>
    } = {}
) {
    const up = vi.fn(
        overrides.up ??
            (() =>
                Effect.succeed({
                    project: 'test',
                    services: [],
                    output: '',
                }))
    )
    const config = vi.fn(overrides.config ?? (() => Effect.succeed('{}')))
    const shape = {
        projectName: 'nextjs-nestjs',
        composeFile: '/compose.yml',
        managed: true,
        up,
        down: () =>
            Effect.succeed({ project: 'test', services: [], output: '' }),
        build: () =>
            Effect.succeed({ project: 'test', services: [], output: '' }),
        buildImage: () =>
            Effect.succeed({ project: 'test', services: [], output: '' }),
        pullImages: () =>
            Effect.succeed({ project: 'test', services: [], output: '' }),
        tagImage: () =>
            Effect.succeed({ project: 'test', services: [], output: '' }),
        ps: () => Effect.succeed([]),
        config,
    }
    return { shape: shape as unknown as ComposeStackShape, up, config }
}

function setupHttpGet(
    options: {
        readonly phase?: 'ready' | 'awaiting' | 'failed' | 'unparseable'
        readonly dashboard?: 'ok' | 'error'
    } = {}
): (
    url: string,
    hostHeader: string | undefined
) => Promise<InstallHttpObservation> {
    const phase = options.phase ?? 'ready'
    const dashboard = options.dashboard ?? 'ok'
    return (url: string): Promise<InstallHttpObservation> => {
        if (url.includes('/setup/health')) {
            const body =
                phase === 'unparseable'
                    ? '{}'
                    : JSON.stringify({
                          details: {
                              setup: {
                                  phase,
                                  detail:
                                      phase === 'failed'
                                          ? 'database provisioning failed'
                                          : 'waiting',
                              },
                          },
                      })
            return Promise.resolve({
                kind: 'response',
                status: phase === 'ready' ? 200 : 503,
                body,
            })
        }
        return dashboard === 'ok'
            ? Promise.resolve({ kind: 'response', status: 200, body: 'ok' })
            : Promise.resolve({
                  kind: 'error',
                  message: 'connection refused',
              })
    }
}

function makeInstaller(
    options: {
        readonly env?: NodeJS.ProcessEnv
        readonly report?: InstallPreflightReport
        readonly compose?: ReturnType<typeof fakeCompose>
        readonly httpGet?: (
            url: string,
            hostHeader: string | undefined
        ) => Promise<InstallHttpObservation>
    } = {}
) {
    const root = temporaryDirectory()
    const dataPath = join(root, 'state')
    const compose = options.compose ?? fakeCompose()
    const env = {
        DEPLOYER_INSTALL_POLL_MS: '1',
        DEPLOYER_INSTALL_WAIT_MS: '500',
        DEPLOYER_DASHBOARD_WAIT_MS: '500',
        ...options.env,
    }
    const preflight = fakePreflight(options.report ?? preflightReport())
    const httpGet = options.httpGet ?? setupHttpGet()
    const text = vi.fn((_text: string) => Effect.void)
    const output = { text } as unknown as CliOutput['Service']
    const service = new InstallerService.live({
        env,
        productRoot: root,
        dataPath,
        orchestratorUrl: 'http://127.0.0.1:3100',
        compose: () => compose.shape,
        httpGet,
    })
    const run = <A>(
        effect: Effect.Effect<A, unknown, InstallPreflight | CliOutput>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    InstallPreflight,
                    preflight as unknown as InstallPreflight['Service']
                ),
                Effect.provideService(CliOutput, output)
            )
        )
    return {
        root,
        dataPath,
        env,
        compose,
        service,
        preflight,
        httpGet,
        output,
        text,
        run,
    }
}

function runInstall(
    installer: ReturnType<typeof makeInstaller>,
    input: InstallInput = {}
): Promise<CommandResult<InstallReport>> {
    return installer.run(installer.service.install(input))
}

describe('installer env writer', () => {
    it('creates the env file once with 0600 and strong secrets', () => {
        const root = temporaryDirectory()
        const envFile = join(root, '.env')
        const result = ensureInstallEnv({ envFile, env: {} })

        expect(result.written).toEqual([
            'COMPOSE_PROJECT_NAME',
            'AUTH_SECRET',
            'MANAGED_GLOBAL_DB_PASSWORD',
            'SETUP_CLAIM_TOKEN',
        ])
        expect(result.projectName).toBe('nextjs-nestjs')
        expect(statSync(envFile).mode & 0o777).toBe(0o600)
        const text = readFileSync(envFile, 'utf8')
        expect(
            (installEnvValue(text, 'AUTH_SECRET') ?? '').length
        ).toBeGreaterThanOrEqual(32)
        expect(installEnvValue(text, 'SETUP_CLAIM_TOKEN')).toMatch(
            /^[0-9a-f]{48}$/
        )
    })

    it('keeps an existing file byte-for-byte and only appends missing keys', () => {
        const root = temporaryDirectory()
        const envFile = join(root, '.env')
        const auth = 'a'.repeat(48)
        writeFileSync(
            envFile,
            `AUTH_SECRET=${auth}\nMANAGED_GLOBAL_DB_PASSWORD=keep-me\nCUSTOM=1\n`,
            { mode: 0o600 }
        )
        const before = readFileSync(envFile, 'utf8')
        const result = ensureInstallEnv({
            envFile,
            requestedProject: 'acme',
            env: {},
        })
        const after = readFileSync(envFile, 'utf8')

        expect(after.startsWith(before)).toBe(true)
        expect(installEnvValue(after, 'AUTH_SECRET')).toBe(auth)
        expect(installEnvValue(after, 'COMPOSE_PROJECT_NAME')).toBe('acme')
        expect(result.written).toEqual([
            'COMPOSE_PROJECT_NAME',
            'SETUP_CLAIM_TOKEN',
        ])
        expect(result.claimToken).toMatch(/^[0-9a-f]{48}$/)
    })

    it('leaves a complete env file untouched', () => {
        const root = temporaryDirectory()
        const envFile = join(root, '.env')
        const complete = [
            'COMPOSE_PROJECT_NAME=nextjs-nestjs',
            `AUTH_SECRET=${'b'.repeat(64)}`,
            'MANAGED_GLOBAL_DB_PASSWORD=generated-once',
            `SETUP_CLAIM_TOKEN=${'c'.repeat(48)}`,
            '',
        ].join('\n')
        writeFileSync(envFile, complete, { mode: 0o600 })
        const result = ensureInstallEnv({ envFile, env: {} })
        expect(result.written).toEqual([])
        expect(readFileSync(envFile, 'utf8')).toBe(complete)
    })

    it('does not rename a project the env file already names', () => {
        const root = temporaryDirectory()
        const envFile = join(root, '.env')
        writeFileSync(
            envFile,
            `COMPOSE_PROJECT_NAME=existing\nAUTH_SECRET=${'d'.repeat(64)}\n`,
            { mode: 0o600 }
        )
        const result = ensureInstallEnv({
            envFile,
            requestedProject: 'acme',
            env: {},
        })
        expect(result.projectName).toBe('existing')
        expect(result.written).toEqual([
            'MANAGED_GLOBAL_DB_PASSWORD',
            'SETUP_CLAIM_TOKEN',
        ])
    })

    it('refuses a short AUTH_SECRET', () => {
        const root = temporaryDirectory()
        const envFile = join(root, '.env')
        writeFileSync(envFile, 'AUTH_SECRET=too-short\n', { mode: 0o600 })
        expect(() => ensureInstallEnv({ envFile, env: {} })).toThrow(
            InstallEnvError
        )
    })

    it('refuses a known placeholder AUTH_SECRET', () => {
        const root = temporaryDirectory()
        const envFile = join(root, '.env')
        writeFileSync(envFile, 'AUTH_SECRET=changeme\n', {
            mode: 0o600,
        })
        try {
            ensureInstallEnv({ envFile, env: {} })
            throw new Error('expected a refusal')
        } catch (error) {
            expect(error).toBeInstanceOf(InstallEnvError)
            expect((error as InstallEnvError).reason).toContain('placeholder')
        }
    })
})

describe('installer steps', () => {
    it('--check validates preflight, env and compose without starting anything', async () => {
        const installer = makeInstaller()
        const result = await runInstall(installer, { check: true })

        expect(result.exitCode).toBeUndefined()
        expect(result.data.checked).toBe(true)
        expect(result.data.status).toBe('in_progress')
        expect(installer.compose.up).not.toHaveBeenCalled()
        expect(installer.compose.config).toHaveBeenCalledOnce()
        const states = Object.fromEntries(
            result.data.steps.map((step) => [step.id, step.state])
        )
        expect(states).toMatchObject({
            preflight: 'done',
            env: 'done',
            'compose-config': 'done',
            start: 'skipped',
            'setup-health': 'skipped',
            dashboard: 'skipped',
        })
        expect(readInstallState(installer.dataPath)?.status).toBe('in_progress')
    })

    it('starts the full profile (no --no-deps) and waits for health and dashboard', async () => {
        const installer = makeInstaller()
        const result = await runInstall(installer)

        expect(result.exitCode).toBeUndefined()
        expect(result.data.status).toBe('completed')
        expect(installer.compose.up).toHaveBeenCalledWith({
            services: [],
            profiles: ['all'],
            noDeps: false,
        })
        const health = result.data.steps.find(
            (step) => step.id === 'setup-health'
        )
        expect(health?.detail).toContain('200')
        expect(health?.detail).toContain('ready')
        expect(
            result.data.steps.find((step) => step.id === 'dashboard')?.state
        ).toBe('done')
        expect(readInstallState(installer.dataPath)?.status).toBe('completed')
        expect(result.data.claimUrl).toMatch(
            /^http:\/\/setup\.deployer\.localhost\/\?claim=[0-9a-f]{48}$/
        )
        expect(result.human.split(result.data.claimUrl ?? '').length - 1).toBe(
            1
        )
    })

    it('polls loopback with the setup Host header', async () => {
        const httpGet = vi.fn(setupHttpGet())
        const installer = makeInstaller({ httpGet })
        await runInstall(installer)

        // The poll passes an AbortSignal as its third argument (the abort-signal
        // ratchet); the contract this test guards is the URL and the setup Host.
        const polls = httpGet.mock.calls.map((call) => [call[0], call[1]])
        expect(polls).toContainEqual([
            'http://127.0.0.1:80/setup/health',
            'setup.deployer.localhost',
        ])
        expect(polls).toContainEqual([
            'http://127.0.0.1:80/',
            'web.deployer.localhost',
        ])
    })

    it('--no-wait leaves the install in progress, never completed', async () => {
        const httpGet = vi.fn(setupHttpGet())
        const installer = makeInstaller({ httpGet })
        const result = await runInstall(installer, { wait: false })

        expect(installer.compose.up).toHaveBeenCalledOnce()
        expect(result.data.status).toBe('in_progress')
        expect(
            result.data.steps
                .filter((step) => step.state === 'skipped')
                .map((step) => step.id)
        ).toEqual(['setup-health', 'dashboard'])
        expect(httpGet).not.toHaveBeenCalled()
        expect(readInstallState(installer.dataPath)?.status).toBe('in_progress')
        expect(result.human.split(result.data.claimUrl ?? '').length - 1).toBe(
            1
        )
    })

    it('treats an awaiting setup as a resumable install, not a failure', async () => {
        const httpGet = vi.fn(setupHttpGet({ phase: 'awaiting' }))
        const installer = makeInstaller({
            env: { DEPLOYER_INSTALL_SETUP_WAIT_MS: '20' },
            httpGet,
        })
        const result = await runInstall(installer)

        expect(result.exitCode).toBeUndefined()
        expect(result.data.status).toBe('in_progress')
        expect(result.data.claimUrl).toBeDefined()
        const dashboard = result.data.steps.find(
            (step) => step.id === 'dashboard'
        )
        expect(dashboard?.state).toBe('skipped')
        expect(dashboard?.detail).toContain('awaiting the operator')
        expect(dashboard?.detail).toContain('re-run `deployer install`')
        expect(
            result.data.steps.find((step) => step.id === 'setup-health')?.state
        ).toBe('done')
        expect(readInstallState(installer.dataPath)?.status).toBe('in_progress')
        // The claim URL is printed before the long wait so the operator can act.
        expect(installer.text).toHaveBeenCalled()
        const announced = installer.text.mock.calls
            .map((call) => call[0])
            .join('\n')
        expect(announced).toContain(result.data.claimUrl ?? '')
        // The dashboard is not provisioned yet, so it is never polled.
        expect(
            httpGet.mock.calls.some(([url]) => url === 'http://127.0.0.1:80/')
        ).toBe(false)
    })

    it('treats an unparseable health body as awaiting, never as ready', async () => {
        const installer = makeInstaller({
            env: { DEPLOYER_INSTALL_SETUP_WAIT_MS: '20' },
            httpGet: vi.fn(setupHttpGet({ phase: 'unparseable' })),
        })
        const result = await runInstall(installer)

        expect(result.exitCode).toBeUndefined()
        expect(result.data.status).toBe('in_progress')
        expect(
            result.data.steps.find((step) => step.id === 'dashboard')?.state
        ).toBe('skipped')
    })

    it('fails when the dashboard does not answer after setup is ready', async () => {
        const installer = makeInstaller({
            env: { DEPLOYER_DASHBOARD_WAIT_MS: '20' },
            httpGet: vi.fn(
                setupHttpGet({ phase: 'ready', dashboard: 'error' })
            ),
        })
        const result = await runInstall(installer)

        expect(result.exitCode).toBe(4)
        expect(result.data.status).toBe('failed')
        const dashboard = result.data.steps.find(
            (step) => step.id === 'dashboard'
        )
        expect(dashboard?.state).toBe('failed')
        expect(dashboard?.code).toBe('INSTALL_HEALTH_TIMEOUT')
        expect(readInstallState(installer.dataPath)?.status).toBe('failed')
    })

    it('fails the setup-health step when the setup phase failed', async () => {
        const installer = makeInstaller({
            httpGet: vi.fn(setupHttpGet({ phase: 'failed' })),
        })
        const result = await runInstall(installer)

        expect(result.exitCode).toBe(4)
        expect(result.data.status).toBe('failed')
        const health = result.data.steps.find(
            (step) => step.id === 'setup-health'
        )
        expect(health?.state).toBe('failed')
        expect(health?.code).toBe('INSTALL_SETUP_FAILED')
        expect(health?.detail).toContain('database provisioning failed')
        expect(
            result.data.steps.find((step) => step.id === 'dashboard')?.state
        ).toBe('pending')
        expect(readInstallState(installer.dataPath)?.status).toBe('failed')
    })

    it('parses the setup-ready wait timeout with a 1000 ms floor', () => {
        expect(installSetupWaitMs({})).toBe(600_000)
        expect(
            installSetupWaitMs({ DEPLOYER_INSTALL_SETUP_WAIT_MS: '5000' })
        ).toBe(5_000)
        expect(
            installSetupWaitMs({ DEPLOYER_INSTALL_SETUP_WAIT_MS: '10' })
        ).toBe(1_000)
        expect(
            installSetupWaitMs({ DEPLOYER_INSTALL_SETUP_WAIT_MS: 'nope' })
        ).toBe(600_000)
    })

    it('derives the claim host from DEPLOYER_PREFIX and the tunnel from a remote setup URL', async () => {
        const prefixed = makeInstaller({
            env: { DEPLOYER_PREFIX: 'acme' },
        })
        const prefixResult = await runInstall(prefixed, { wait: false })
        const prefixToken = installEnvValue(
            readFileSync(join(prefixed.root, '.env'), 'utf8'),
            'SETUP_CLAIM_TOKEN'
        )
        expect(prefixResult.data.claimUrl).toBe(
            `http://setup.acme.deployer.localhost/?claim=${prefixToken ?? ''}`
        )
        expect(prefixResult.data.tunnel).toBeUndefined()

        const remote = makeInstaller({
            env: {
                DEPLOYER_SETUP_URL: 'https://setup.example.com',
                DEPLOYER_SSH_USER: 'ops',
                DEPLOYER_SSH_HOST: 'node.example.com',
            },
        })
        const remoteResult = await runInstall(remote, { wait: false })
        expect(
            remoteResult.data.claimUrl?.startsWith(
                'https://setup.example.com/?claim='
            )
        ).toBe(true)
        expect(remoteResult.data.tunnel).toBe(
            'sudo ssh -N -L 80:127.0.0.1:80 ops@node.example.com'
        )
    })

    it('reports a failed setup-health step with INSTALL_HEALTH_TIMEOUT when the poll times out', async () => {
        const installer = makeInstaller({
            env: { DEPLOYER_INSTALL_WAIT_MS: '20' },
            httpGet: vi.fn(() =>
                Promise.resolve({
                    kind: 'error' as const,
                    message: 'connection refused',
                })
            ),
        })
        const result = await runInstall(installer)

        expect(result.exitCode).toBe(4)
        expect(result.data.status).toBe('failed')
        const health = result.data.steps.find(
            (step) => step.id === 'setup-health'
        )
        expect(health?.state).toBe('failed')
        expect(health?.code).toBe('INSTALL_HEALTH_TIMEOUT')
        expect(result.human).toContain('hint:')
        const persisted = readInstallState(installer.dataPath)
        expect(persisted?.status).toBe('failed')
        expect(
            persisted?.steps.find((step) => step.id === 'setup-health')?.state
        ).toBe('failed')
    })

    it('refuses a completed install without --force, and resumes a failed one', async () => {
        const installer = makeInstaller()
        const steps = pendingInstallSteps()
        writeInstallState(installer.dataPath, {
            version: 1,
            status: 'completed',
            steps,
            startedAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            completedAt: '2026-01-01T00:00:00.000Z',
            projectName: 'nextjs-nestjs',
            envFile: join(installer.root, '.env'),
        })

        await expect(runInstall(installer)).rejects.toMatchObject({
            code: 'INSTALL_ALREADY_COMPLETE',
            exitCode: 1,
        })
        expect(installer.preflight.run).not.toHaveBeenCalled()

        writeInstallState(installer.dataPath, {
            version: 1,
            status: 'failed',
            steps,
            startedAt: '2025-12-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            projectName: 'nextjs-nestjs',
            envFile: join(installer.root, '.env'),
        })
        const resumed = await runInstall(installer)
        expect(resumed.data.status).toBe('completed')
        expect(readInstallState(installer.dataPath)?.startedAt).toBe(
            '2025-12-01T00:00:00.000Z'
        )
    })

    it('re-runs a completed install with --force without rotating its secrets', async () => {
        const installer = makeInstaller()
        await runInstall(installer)
        const envBefore = readFileSync(join(installer.root, '.env'), 'utf8')

        const forced = await runInstall(installer, { force: true })
        expect(forced.data.status).toBe('completed')
        expect(installer.compose.up).toHaveBeenCalledTimes(2)
        expect(readFileSync(join(installer.root, '.env'), 'utf8')).toBe(
            envBefore
        )
    })

    it('fails the env step (exit 3) on a short existing AUTH_SECRET', async () => {
        const installer = makeInstaller()
        writeFileSync(join(installer.root, '.env'), 'AUTH_SECRET=short\n', {
            mode: 0o600,
        })
        const result = await runInstall(installer)

        expect(result.exitCode).toBe(3)
        expect(result.data.status).toBe('failed')
        expect(result.data.steps.find((step) => step.id === 'env')?.code).toBe(
            'INSTALL_ENV_INVALID'
        )
        expect(installer.compose.config).not.toHaveBeenCalled()
        expect(installer.compose.up).not.toHaveBeenCalled()
    })

    it('passes --build through to Compose', async () => {
        const installer = makeInstaller()
        const result = await runInstall(installer, { build: true })
        expect(result.data.status).toBe('completed')
        expect(installer.compose.up).toHaveBeenCalledWith({
            services: [],
            profiles: ['all'],
            noDeps: false,
            build: true,
        })
    })
})

/**
 * Every environment key `install-preflight.ts` reads, set explicitly so the
 * spec never inherits the runner's environment. A new env read in the service
 * fails the guard test below until it is listed here.
 */
const PREFLIGHT_ENV = {
    HOSTNAME: '',
    DEPLOYER_SETUP_HOST: '',
    DEPLOYER_PUBLIC_HOST: '',
    DEPLOYER_SETUP_URL: '',
    DEPLOYER_PREFIX: '',
} satisfies NodeJS.ProcessEnv

describe('install preflight', () => {
    it('explicitly sets every environment key the preflight reads', () => {
        const source = readFileSync(
            new URL('./install-preflight.ts', import.meta.url),
            'utf8'
        )
        const keys = new Set(
            [...source.matchAll(/\benv\.([A-Z][A-Z0-9_]*)/g)].map(
                (match) => match[1] ?? ''
            )
        )
        expect(keys.size).toBeGreaterThan(0)
        for (const key of keys) {
            if (!Object.hasOwn(PREFLIGHT_ENV, key)) {
                throw new Error(
                    `installer.spec.ts does not set ${key}, which install-preflight.ts reads`
                )
            }
        }
    })

    function preflightFor(options: {
        readonly env?: NodeJS.ProcessEnv
        readonly platform?: NodeJS.Platform
        readonly arch?: string
        readonly serverVersion?: string | null
        readonly containers?: readonly Record<string, unknown>[] | null
        readonly runner?: CommandRunnerShape
        readonly dnsLookup?: (host: string) => Promise<readonly string[]>
    }) {
        const root = temporaryDirectory()
        const docker = {
            info: () =>
                options.serverVersion === null
                    ? Effect.fail({ _tag: 'DockerUnavailable' })
                    : Effect.succeed({
                          ServerVersion: options.serverVersion ?? '27.1.1',
                      }),
            containers: {
                list: () => Effect.succeed(options.containers ?? []),
            },
        } as unknown as DockerEngine['Service']
        const runner: CommandRunnerShape = options.runner ?? {
            run: () =>
                Effect.succeed({
                    code: 0,
                    stdout: '2.29.7\n',
                    stderr: '',
                }),
        }
        const service = new InstallPreflight.live({
            env: { ...PREFLIGHT_ENV, ...options.env },
            productRoot: root,
            dataPath: join(root, 'state'),
            docker,
            runner,
            platform: options.platform ?? 'linux',
            arch: options.arch ?? 'x64',
            ...(options.dnsLookup === undefined
                ? {}
                : { dnsLookup: options.dnsLookup }),
        })
        return { service, root }
    }

    it('fails a non-linux/amd64-or-arm64 host', async () => {
        const { service } = preflightFor({
            platform: 'darwin',
            arch: 'arm64',
        })
        const report = await Effect.runPromise(
            service.run({ force: false, projectName: 'nextjs-nestjs' })
        )
        expect(report.ready).toBe(false)
        expect(
            report.checks.find((check) => check.id === 'arch')?.outcome
        ).toBe('failed')
    })

    it('fails Compose v1', async () => {
        const { service } = preflightFor({
            runner: {
                run: () =>
                    Effect.succeed({
                        code: 0,
                        stdout: '1.29.2\n',
                        stderr: '',
                    }),
            },
        })
        const report = await Effect.runPromise(
            service.run({ force: false, projectName: 'nextjs-nestjs' })
        )
        expect(
            report.checks.find((check) => check.id === 'compose')?.outcome
        ).toBe('failed')
    })

    it('reports the shared ports check and a project container as installed', async () => {
        const { service } = preflightFor({
            containers: [
                {
                    Id: 'c1',
                    Labels: { 'com.docker.compose.project': 'nextjs-nestjs' },
                    Names: ['/nextjs-nestjs-setup-prod-1'],
                    Ports: [],
                },
            ],
        })
        const report = await Effect.runPromise(
            service.run({ force: false, projectName: 'nextjs-nestjs' })
        )
        expect(report.alreadyInstalled).toBe(true)
        expect(report.installedBy).toBe('containers')
        expect(
            report.checks.find((check) => check.id === 'already-installed')
                ?.outcome
        ).toBe('failed')

        const forced = await Effect.runPromise(
            service.run({ force: true, projectName: 'nextjs-nestjs' })
        )
        expect(
            forced.checks.find((check) => check.id === 'already-installed')
                ?.outcome
        ).toBe('ok')
        // The host-fact rows read the runner's real disk/memory/kernel;
        // --force only lifts the installed refusal, so ready follows them.
        const hostFactsFailed = forced.checks.some(
            (check) =>
                ['disk', 'memory', 'wireguard'].includes(check.id) &&
                check.outcome === 'failed'
        )
        expect(forced.ready).toBe(!hostFactsFailed)
    })

    it('reports a stranger holding port 80 through the shared ports check', async () => {
        const { service } = preflightFor({
            containers: [
                {
                    Id: 'c2',
                    Labels: {},
                    Names: ['/someone-else'],
                    Ports: [{ PublicPort: 80, Type: 'tcp' }],
                },
            ],
        })
        const report = await Effect.runPromise(
            service.run({ force: false, projectName: 'nextjs-nestjs' })
        )
        const ports = report.checks.find((check) => check.id === 'ports')
        expect(ports?.outcome).toBe('failed')
        expect(ports?.detail).toContain(':80')
    })

    it('skips DNS without a public host and fails an unresolvable one', async () => {
        const skipped = preflightFor({})
        const skippedReport = await Effect.runPromise(
            skipped.service.run({
                force: false,
                projectName: 'nextjs-nestjs',
            })
        )
        expect(
            skippedReport.checks.find((check) => check.id === 'dns')?.outcome
        ).toBe('skipped')

        const failing = preflightFor({
            env: { DEPLOYER_SETUP_HOST: 'deploy.example.com' },
            dnsLookup: () => {
                const error = new Error('not found')
                ;(error as NodeJS.ErrnoException).code = 'ENOTFOUND'
                return Promise.reject(error)
            },
        })
        const failingReport = await Effect.runPromise(
            failing.service.run({
                force: false,
                projectName: 'nextjs-nestjs',
            })
        )
        expect(
            failingReport.checks.find((check) => check.id === 'dns')?.outcome
        ).toBe('failed')

        const resolving = preflightFor({
            env: { DEPLOYER_SETUP_HOST: 'deploy.example.com' },
            dnsLookup: () => Promise.resolve(['203.0.113.10']),
        })
        const resolvingReport = await Effect.runPromise(
            resolving.service.run({
                force: false,
                projectName: 'nextjs-nestjs',
            })
        )
        expect(
            resolvingReport.checks.find((check) => check.id === 'dns')?.outcome
        ).toBe('ok')
    })

    it('treats *.localhost as loopback without a DNS lookup', async () => {
        const { service } = preflightFor({
            env: { DEPLOYER_PREFIX: 'acme' },
            dnsLookup: () => Promise.reject(new Error('must not be called')),
        })
        const report = await Effect.runPromise(
            service.run({ force: false, projectName: 'nextjs-nestjs' })
        )
        const dns = report.checks.find((check) => check.id === 'dns')
        expect(dns?.outcome).toBe('ok')
        expect(dns?.detail).toContain('loopback')
    })

    it('never claims an unobservable daemon is healthy', async () => {
        const { service } = preflightFor({ serverVersion: null })
        const report = await Effect.runPromise(
            service.run({ force: false, projectName: 'nextjs-nestjs' })
        )
        expect(
            report.checks.find((check) => check.id === 'docker')?.outcome
        ).toBe('failed')
    })

    it('derives the configured setup host from env', () => {
        expect(configuredSetupHost({})).toBeUndefined()
        expect(configuredSetupHost({ DEPLOYER_PREFIX: 'acme' })?.host).toBe(
            'setup.acme.deployer.localhost'
        )
        expect(
            configuredSetupHost({
                DEPLOYER_SETUP_URL: 'https://setup.example.com/path',
            })?.host
        ).toBe('setup.example.com')
    })
})
