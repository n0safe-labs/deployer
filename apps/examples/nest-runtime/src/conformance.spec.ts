/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the example socket/token env vars before compiling the app; they are runtime inputs, not build inputs */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { Test } from '@nestjs/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { AppModule } from './app.module'
import {
    EXAMPLE_NO_LOGS_TOKEN,
    EXAMPLE_TOKEN,
} from './transport/token-verifier'

import type { INestApplication } from '@nestjs/common'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const CONFORMANCE_SCRIPT = join(REPO_ROOT, 'scripts/runtime-conformance.ts')
const CONFORMANCE_TIMEOUT_MS = 30_000

type ConformanceResult = {
    readonly code: number | null
    readonly signal: NodeJS.Signals | null
    readonly stdout: string
    readonly stderr: string
    readonly timedOut: boolean
    readonly error: Error | undefined
}

/**
 * Run the conformance script asynchronously: the example server lives in this
 * process, so a synchronous spawn would block the event loop and deadlock.
 */
function runConformance(socketPath: string): Promise<ConformanceResult> {
    return new Promise((resolvePromise) => {
        let stdout = ''
        let stderr = ''
        let timedOut = false
        let settled = false

        const child = spawn(
            'bun',
            [
                '--bun',
                CONFORMANCE_SCRIPT,
                '--socket',
                socketPath,
                '--token',
                EXAMPLE_TOKEN,
                '--token-no-logs',
                EXAMPLE_NO_LOGS_TOKEN,
                '--token-no-new-scopes',
                EXAMPLE_NO_LOGS_TOKEN,
            ],
            { cwd: REPO_ROOT, env: process.env }
        )

        const finish = (
            outcome: Pick<ConformanceResult, 'code' | 'signal' | 'error'>
        ) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolvePromise({ ...outcome, stdout, stderr, timedOut })
        }

        const timer = setTimeout(() => {
            timedOut = true
            child.kill('SIGKILL')
            finish({ code: null, signal: 'SIGKILL', error: undefined })
        }, CONFORMANCE_TIMEOUT_MS)

        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => {
            stdout += chunk
        })
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (chunk: string) => {
            stderr += chunk
        })
        child.on('error', (error: Error) => {
            finish({ code: null, signal: null, error })
        })
        child.on('close', (code, signal) => {
            finish({ code, signal, error: undefined })
        })
    })
}

describe('runtime conformance against the example app', () => {
    let app: INestApplication
    let socketPath: string
    let socketDir: string
    let booted = false

    beforeAll(async () => {
        socketDir = mkdtempSync(join(tmpdir(), 'nrt-conf-'))
        socketPath = join(socketDir, 's.sock')
        process.env.RUNTIME_EXAMPLE_SOCKET = socketPath
        process.env.RUNTIME_EXAMPLE_TOKEN = EXAMPLE_TOKEN
        process.env.RUNTIME_EXAMPLE_TOKEN_NO_LOGS = EXAMPLE_NO_LOGS_TOKEN

        const moduleRef = await Test.createTestingModule({
            imports: [AppModule],
        }).compile()
        app = moduleRef.createNestApplication()
        await app.init()
        booted = true
    }, 30_000)

    afterAll(async () => {
        if (booted) {
            await app.close()
        }
        if (socketDir) {
            rmSync(socketDir, { recursive: true, force: true })
        }
    }, 30_000)

    it('passes every real-mode conformance vector over the Unix socket', async () => {
        const result = await runConformance(socketPath)
        if (
            result.error !== undefined ||
            result.timedOut ||
            result.code !== 0
        ) {
            throw new Error(
                `runtime-conformance failed: status=${String(result.code)}, signal=${String(result.signal)}, timedOut=${String(result.timedOut)}, error=${result.error?.message ?? 'none'}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
            )
        }

        expect(result.stdout).toContain('PASS real: 40 passed, 0 skipped')
        const reportLines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/)
        expect(reportLines.some((line) => line.startsWith('FAIL'))).toBe(false)
        expect(reportLines.some((line) => line.startsWith('SKIP'))).toBe(false)
    }, 60_000)
})
