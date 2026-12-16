import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { checkProtocolCoverage } from './protocol-coverage'
import { checkRuntimeSdkPublish } from './check-runtime-sdk-publish'
import {
    main,
    parseHarnessArgs,
    runRealConformance,
    spawnReadyAgent,
    type ConformanceInvocation,
} from './runtime-conformance-real'
import { parseWrapperArgs, runReadyWrapper } from './node-agent-ready-wrapper'

const here = dirname(fileURLToPath(import.meta.url))
const fixtures = join(here, 'fixtures')
const bun = process.execPath

function commandFor(fixture: string): string {
    return `"${bun}" "${join(fixtures, fixture)}"`
}

describe('real node-agent conformance harness', () => {
    it('spawns an agent, waits for READY <socket>, and invokes conformance with --socket', async () => {
        const invocations: ConformanceInvocation[] = []
        let liveDuringInvocation = false
        const result = await runRealConformance(
            { command: commandFor('ready-agent.ts') },
            {
                invokeConformance: async (invocation) => {
                    invocations.push(invocation)
                    liveDuringInvocation = existsSync(invocation.socketPath)
                    return { exitCode: 0, stdout: 'ok\n', stderr: '' }
                },
                onOutput: () => undefined,
            }
        )
        expect(result.status).toBe('passed')
        expect(result.exitCode).toBe(0)
        expect(liveDuringInvocation).toBe(true)
        expect(invocations).toHaveLength(1)
        expect(invocations[0]?.socketPath).toMatch(/runtime\.sock$/u)
        expect(invocations[0]?.json).toBe(false)
    })

    it('returns unavailable exit 2 when command is missing', async () => {
        expect(parseHarnessArgs([]).ok).toBe(false)
        const result = await runRealConformance(
            {},
            { onOutput: () => undefined }
        )
        expect(result.status).toBe('unavailable')
        expect(result.exitCode).toBe(2)
        expect(result.reason?.code).toBe('agent-command-missing')
        expect(result.reason?.message).toContain('--command')
    })

    it('returns exit 2 with typed reason when the agent command cannot start', async () => {
        const result = await runRealConformance(
            { command: '/definitely/not/a/node-agent-binary' },
            { onOutput: () => undefined }
        )
        expect(result.exitCode).toBe(2)
        expect(result.status).toBe('unavailable')
        // shell reports 127 as an exit before READY; either typed reason is acceptable
        expect(['agent-start-failed', 'agent-exited']).toContain(
            result.reason?.code
        )
        expect(result.reason?.message).toMatch(/node-agent|Node agent/iu)
    })

    it('returns exit 2 when the agent exits before READY and includes stderr', async () => {
        const result = await runRealConformance(
            { command: commandFor('exit-before-ready.ts') },
            { onOutput: () => undefined }
        )
        expect(result.exitCode).toBe(2)
        expect(result.reason?.code).toBe('agent-exited')
        expect(result.reason?.message).toContain('missing DEPLOYER_NODE_ID')
    })

    it('returns exit 2 on READY timeout (bounded)', async () => {
        const started = Date.now()
        const result = await runRealConformance(
            { command: commandFor('silent-agent.ts'), readyTimeoutMs: 250 },
            { onOutput: () => undefined }
        )
        expect(result.exitCode).toBe(2)
        expect(result.reason?.code).toBe('ready-timeout')
        expect(Date.now() - started).toBeLessThan(5_000)
    })

    it('returns exit 2 when the supplied socket is absent (no fake pass)', async () => {
        const result = await runRealConformance(
            { socketPath: join(fixtures, 'does-not-exist.sock') },
            { onOutput: () => undefined }
        )
        expect(result.exitCode).toBe(2)
        expect(result.reason?.code).toBe('socket-missing')
    })

    it('parses flags and reports JSON unavailable on invalid arguments', async () => {
        const parsed = parseHarnessArgs([
            '--command',
            'node-agent --serve',
            '--filter',
            'unary',
            '--json',
            '--ready-timeout-ms',
            '5000',
        ])
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.options.command).toBe('node-agent --serve')
        expect(parsed.options.filter).toBe('unary')
        expect(parsed.options.readyTimeoutMs).toBe(5_000)
        expect(await main(['--json'])).toBe(2)
    })

    it('kills a child whose READY path is not a live socket', async () => {
        const spawned = await spawnReadyAgent(
            `"${bun}" -e "process.stdout.write('READY /tmp/not-a-socket-g05\\\\n'); setTimeout(()=>{}, 10000)"`
        )
        expect(spawned.ok).toBe(true)
        if (!spawned.ok) return
        await spawned.stop()
    })
})

describe('node-agent READY wrapper', () => {
    it('spawns a child that binds the socket and prints READY once live', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'g05-wrap-'))
        const socketPath = join(dir, 'runtime.sock')
        const parsed = parseWrapperArgs([
            '--socket',
            socketPath,
            '--command',
            commandFor('bind-socket-agent.ts'),
            '--ready-timeout-ms',
            '5000',
        ])
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        let readyAt = ''
        const result = await runReadyWrapper(parsed.options, {
            keepAlive: false,
            onReady: (path) => {
                readyAt = path
            },
        })
        expect(result.exitCode).toBe(0)
        expect(readyAt).toBe(socketPath)
        await new Promise((resolve) => setTimeout(resolve, 100))
        rmSync(dir, { recursive: true, force: true })
    })

    it('returns exit 2 when the child exits before binding', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'g05-wrap-fail-'))
        const socketPath = join(dir, 'runtime.sock')
        const options = {
            socketPath,
            command: commandFor('exit-before-ready.ts'),
            readyTimeoutMs: 3_000,
        }
        let reason = ''
        const result = await runReadyWrapper(options, {
            keepAlive: false,
            onUnavailable: (code) => {
                reason = code
            },
        })
        expect(result.exitCode).toBe(2)
        expect(reason).toBe('agent-exited')
        rmSync(dir, { recursive: true, force: true })
    })
})

describe('registry coverage and publishability checks', () => {
    it('emits per-procedure coverage summary and gaps', async () => {
        const report = await checkProtocolCoverage({
            probeAgent: false,
            now: '2026-12-16T00:00:00.000Z',
        })
        expect(report.protocolVersion).toBe(1)
        expect(report.summary.procedures).toBeGreaterThanOrEqual(35)
        expect(report.summary.vectors).toBeGreaterThanOrEqual(100)
        expect(report.procedures).toHaveLength(report.summary.procedures)
        for (const procedure of report.procedures) {
            expect(procedure.id).toBeTruthy()
            expect(Array.isArray(procedure.vectors)).toBe(true)
            expect(typeof procedure.openapi).toBe('boolean')
            expect(typeof procedure.openapiSuccessSchema).toBe('boolean')
        }
        expect(report.summary.issues).toBe(report.issues.length)
    })

    it('accepts a publishable runtime-sdk fixture and rejects the private manifest', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'g05-publish-'))
        const pkgDir = join(dir, 'packages/runtime-sdk')
        mkdirSync(pkgDir, { recursive: true })
        for (const name of ['client', 'contract', 'openapi', 'server']) {
            const orpcDir = join(pkgDir, 'node_modules/@orpc', name)
            mkdirSync(orpcDir, { recursive: true })
            writeFileSync(
                join(orpcDir, 'package.json'),
                JSON.stringify({ version: '2.0.0-beta.46' }),
                'utf8'
            )
        }
        const publishable = {
            name: '@deployer/runtime-sdk',
            version: '1.0.0',
            license: 'MIT',
            type: 'module',
            files: ['dist', 'README.md', 'API.md'],
            exports: {
                '.': {
                    types: './dist/types/index.d.ts',
                    import: './dist/esm/index.mjs',
                },
                './testing': {
                    types: './dist/types/testing/index.d.ts',
                    import: './dist/esm/testing/index.mjs',
                },
            },
            publishConfig: { access: 'public', provenance: true },
            repository: {
                type: 'git',
                url: 'git+https://github.com/n0safe-labs/deployer.git',
                directory: 'packages/runtime-sdk',
            },
            dependencies: {
                '@orpc/client': '2.0.0-beta.46',
                '@orpc/contract': '2.0.0-beta.46',
                '@orpc/openapi': '2.0.0-beta.46',
            },
            peerDependencies: {
                '@orpc/client': '2.0.0-beta.46',
                '@orpc/contract': '2.0.0-beta.46',
                '@orpc/openapi': '2.0.0-beta.46',
                '@orpc/server': '2.0.0-beta.46',
            },
        }
        writeFileSync(
            join(pkgDir, 'package.json'),
            JSON.stringify(publishable),
            'utf8'
        )
        writeFileSync(
            join(pkgDir, 'pkg-build.config.ts'),
            "export default { external: ['@orpc/client', '@orpc/contract', '@orpc/openapi'] }\n",
            'utf8'
        )
        const good = await checkRuntimeSdkPublish({ rootDir: dir })
        expect(good.ok).toBe(true)
        expect(good.issues).toEqual([])
        expect(good.smoke.distPresent).toBe(false)
        expect(good.pending.join(' ')).toContain('dist/ is not built')
        const requiredDist = await checkRuntimeSdkPublish({
            rootDir: dir,
            requireDist: true,
        })
        expect(requiredDist.ok).toBe(false)
        expect(
            requiredDist.issues.some((issue) => issue.code === 'dist-missing')
        ).toBe(true)

        writeFileSync(
            join(pkgDir, 'package.json'),
            JSON.stringify({ ...publishable, private: true }),
            'utf8'
        )
        const bad = await checkRuntimeSdkPublish({ rootDir: dir })
        expect(bad.ok).toBe(false)
        expect(
            bad.issues.some((issue) => issue.code === 'package-private')
        ).toBe(true)
        rmSync(dir, { recursive: true, force: true })
    })
})
