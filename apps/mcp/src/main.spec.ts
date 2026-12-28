import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'

const MAIN_PATH = fileURLToPath(new URL('./main.ts', import.meta.url))
const BUN_BINARY = typeof Bun !== 'undefined' ? process.execPath : 'bun'

function asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`Expected object, received ${typeof value}`)
    }
    return value as Record<string, unknown>
}

function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
    return {
        ...process.env,
        NO_COLOR: '1',
        ...extra,
    }
}

async function withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    message: string
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    reject(new Error(message))
                }, timeoutMs)
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

type ChildResult = {
    readonly code: number | null
    readonly signal: NodeJS.Signals | null
    readonly stdout: string
    readonly stderr: string
}

function runChild(
    extraEnv: Record<string, string>,
    timeoutMs = 5000
): Promise<ChildResult> {
    return new Promise((resolve, reject) => {
        const child = spawn(BUN_BINARY, [MAIN_PATH], {
            cwd: tmpdir(),
            env: childEnv(extraEnv),
            stdio: 'pipe',
        })
        let stdout = ''
        let stderr = ''
        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => {
            stdout += chunk
        })
        child.stderr.on('data', (chunk: string) => {
            stderr += chunk
        })
        child.stdin.on('error', () => undefined)
        const timer = setTimeout(() => {
            child.kill('SIGKILL')
            reject(
                new Error(
                    `child timed out; stdout=${JSON.stringify(stdout)} stderr=${JSON.stringify(stderr)}`
                )
            )
        }, timeoutMs)
        child.once('error', (error) => {
            clearTimeout(timer)
            reject(error)
        })
        child.once('exit', (code, signal) => {
            clearTimeout(timer)
            resolve({ code, signal, stdout, stderr })
        })
        child.stdin.end()
    })
}

function waitForLine(read: () => string, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const startedAt = Date.now()
        const check = (): void => {
            const output = read()
            const newline = output.indexOf('\n')
            if (newline >= 0) {
                resolve(output.slice(0, newline).replace(/\r$/u, ''))
                return
            }
            if (Date.now() - startedAt >= timeoutMs) {
                reject(
                    new Error(
                        `Timed out waiting for stdout line: ${JSON.stringify(output)}`
                    )
                )
                return
            }
            setTimeout(check, 10)
        }
        check()
    })
}

describe('deployer-mcp stdio entrypoint', () => {
    it('exits 1 with empty stdout when DEPLOYER_API_TOKEN is missing', async () => {
        const result = await runChild({
            DEPLOYER_AGENT_API_URL: 'http://127.0.0.1:3114',
            DEPLOYER_API_TOKEN: '',
        })
        expect(result.code).toBe(1)
        expect(result.signal).toBeNull()
        expect(result.stdout).toBe('')
        expect(result.stderr).toContain('DEPLOYER_API_TOKEN is required')
        expect(result.stderr).toContain('deployer-mcp: ')
        expect(result.stderr).not.toContain('secret-token')
    })

    it(
        'exits 1 with empty stdout for invalid Agent API URLs',
        { timeout: 20_000 },
        async () => {
            const token = 'dk_invalid_url_secret_1234567890'
            const cases: readonly [string, RegExp][] = [
                [
                    'https://api.example.com/path?x=1',
                    /query string or fragment/u,
                ],
                [
                    'https://api.example.com/path#frag',
                    /query string or fragment/u,
                ],
                [
                    'https://user:pass@api.example.com',
                    /must not contain credentials/u,
                ],
            ]
            for (const [url, pattern] of cases) {
                const result = await runChild({
                    DEPLOYER_AGENT_API_URL: url,
                    DEPLOYER_API_TOKEN: token,
                })
                expect(result.code).toBe(1)
                expect(result.signal).toBeNull()
                expect(result.stdout).toBe('')
                expect(result.stderr).toContain('deployer-mcp: ')
                expect(result.stderr).toMatch(pattern)
                expect(result.stderr).not.toContain(token)
                expect(result.stderr).not.toContain('pass@')
            }
        }
    )

    it('writes one clean JSON-RPC initialize response line and exits when stdin closes', async () => {
        const token = 'dk_stdio_secret_token_1234567890'
        const child = spawn(BUN_BINARY, [MAIN_PATH], {
            cwd: tmpdir(),
            env: childEnv({
                DEPLOYER_AGENT_API_URL: 'http://127.0.0.1:9',
                DEPLOYER_API_TOKEN: token,
            }),
            stdio: 'pipe',
        })
        let stdout = ''
        let stderr = ''
        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => {
            stdout += chunk
        })
        child.stderr.on('data', (chunk: string) => {
            stderr += chunk
        })
        child.stdin.on('error', () => undefined)
        const exitPromise = new Promise<{
            readonly code: number | null
            readonly signal: NodeJS.Signals | null
        }>((resolve, reject) => {
            child.once('error', reject)
            child.once('exit', (code, signal) => {
                resolve({ code, signal })
            })
        })

        try {
            const initialize = {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: LATEST_PROTOCOL_VERSION,
                    capabilities: {},
                    clientInfo: { name: 'spec', version: '1.0.0' },
                },
            }
            child.stdin.write(`${JSON.stringify(initialize)}\n`)

            const firstLine = await waitForLine(() => stdout, 3000)
            const parsed: unknown = JSON.parse(firstLine)
            const response = asRecord(parsed)
            expect(response.jsonrpc).toBe('2.0')
            expect(response.id).toBe(1)
            const result = asRecord(response.result)
            expect(result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION)
            expect(result.serverInfo).toEqual({
                name: 'deployer-mcp',
                version: '0.3.0',
            })
            const capabilities = asRecord(result.capabilities)
            expect(capabilities.tools).toBeTruthy()
            expect(capabilities.resources).toBeTruthy()
            expect(capabilities.prompts).toBeTruthy()

            child.stdin.end()
            const exit = await withTimeout(
                exitPromise,
                3000,
                'child did not exit after stdin closed'
            )
            expect(exit.code).toBe(0)
            expect(exit.signal).toBeNull()
            expect(stdout).not.toContain(token)
            expect(stderr).not.toContain(token)

            const lines = stdout
                .split(/\r?\n/u)
                .filter((line) => line.trim().length > 0)
            expect(lines).toHaveLength(1)
            expect(lines[0]).toBe(firstLine)
            expect(firstLine.startsWith('{')).toBe(true)
            for (const line of lines) {
                const value: unknown = JSON.parse(line)
                expect(asRecord(value).jsonrpc).toBe('2.0')
            }
        } finally {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill('SIGKILL')
            }
            await exitPromise.catch(() => undefined)
        }
    })
})
