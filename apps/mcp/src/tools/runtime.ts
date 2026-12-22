import { lstatSync, readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'

import { requiredString } from './args'
import { ToolExecutionError, ToolInputError } from './types'

import type { McpConfig } from '../config/config'
import type { ToolDefinition } from './types'

const DEFAULT_RUNTIME_SOCKET = '/run/deployer-runtime/runtime.sock'
const DEFAULT_RUNTIME_TOKEN_FILE = '/run/deployer-runtime-token/token'
const RUNTIME_PROTOCOL_VERSION = 1

export class RuntimeToolUnavailableError extends ToolExecutionError {
    constructor(reason: string, message: string) {
        super(`RUNTIME_UNAVAILABLE [${reason}] ${message}`)
        this.name = 'RuntimeToolUnavailableError'
    }
}

function defined(value: string | undefined): string | undefined {
    if (value === undefined) return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

function readTokenFile(path: string): string | undefined {
    try {
        const token = readFileSync(path, 'utf8').trim()
        return token === '' ? undefined : token
    } catch {
        return undefined
    }
}

function isSocket(path: string): boolean {
    try {
        return lstatSync(path).isSocket()
    } catch {
        return false
    }
}

function redact(text: string, token: string): string {
    if (token === '') return text
    return text.split(token).join('[REDACTED]')
}

export function resolveRuntimeTarget(
    config: McpConfig,
    env: NodeJS.ProcessEnv = process.env
): {
    readonly socketPath: string
    readonly token: string
    readonly tokenFile: string
} {
    const socketPath =
        defined(config.runtimeSocketPath) ??
        defined(env.DEPLOYER_RUNTIME_SOCKET) ??
        DEFAULT_RUNTIME_SOCKET
    const tokenFile =
        defined(config.runtimeTokenFile) ??
        defined(env.DEPLOYER_RUNTIME_TOKEN_FILE) ??
        DEFAULT_RUNTIME_TOKEN_FILE
    const configuredToken = defined(config.runtimeToken)
    const environmentToken = defined(env.DEPLOYER_RUNTIME_TOKEN)
    // readMcpConfig copies the env token into runtimeToken; when the two match
    // it is the env fallback and stays behind the token file.
    const explicitToken =
        configuredToken !== undefined && configuredToken !== environmentToken
            ? configuredToken
            : undefined
    const token =
        explicitToken ??
        readTokenFile(tokenFile) ??
        configuredToken ??
        environmentToken ??
        ''
    return { socketPath, token, tokenFile }
}

/** One debug HTTP request to the local runtime Unix socket. */
export async function runtimeToolRequest(
    config: McpConfig,
    method: string,
    path: string,
    body?: unknown
): Promise<unknown> {
    const target = resolveRuntimeTarget(config)
    if (!isSocket(target.socketPath)) {
        throw new RuntimeToolUnavailableError(
            'missing-socket',
            `Runtime socket ${target.socketPath} is unavailable (missing or not a Unix socket).`
        )
    }
    if (target.token === '') {
        throw new RuntimeToolUnavailableError(
            'missing-token',
            `No runtime workload token: set DEPLOYER_RUNTIME_TOKEN, DEPLOYER_RUNTIME_TOKEN_FILE, or mount ${target.tokenFile}.`
        )
    }
    const normalizedPath = path.startsWith('/v1/') ? `/api${path}` : path
    const payload =
        body === undefined
            ? undefined
            : Buffer.from(JSON.stringify(body), 'utf8')
    const headers: Record<string, string> = {
        authorization: `Bearer ${target.token}`,
        'x-deployer-runtime-version': String(RUNTIME_PROTOCOL_VERSION),
        accept: 'application/json',
    }
    if (payload !== undefined) {
        headers['content-type'] = 'application/json'
        headers['content-length'] = String(payload.byteLength)
    }
    return await new Promise<unknown>((resolve, reject) => {
        let settled = false
        let outgoing: ReturnType<typeof httpRequest>
        const finish = (callback: () => void): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            callback()
        }
        const timer = setTimeout(() => {
            outgoing.destroy()
            finish(() => {
                reject(
                    new RuntimeToolUnavailableError(
                        'timeout',
                        `Runtime call ${method.toUpperCase()} ${normalizedPath} timed out`
                    )
                )
            })
        }, 10_000)
        timer.unref()
        try {
            outgoing = httpRequest(
                {
                    socketPath: target.socketPath,
                    path: normalizedPath,
                    method: method.toUpperCase(),
                    headers,
                    agent: false,
                },
                (incoming) => {
                    const chunks: Buffer[] = []
                    incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
                    incoming.on('end', () => {
                        const text = Buffer.concat(chunks).toString('utf8')
                        const status = incoming.statusCode ?? 0
                        let parsed: unknown = undefined
                        if (text.length > 0) {
                            try {
                                parsed = JSON.parse(text) as unknown
                            } catch {
                                parsed = text
                            }
                        }
                        finish(() => {
                            if (status >= 200 && status < 300) {
                                resolve(parsed)
                                return
                            }
                            const record =
                                typeof parsed === 'object' && parsed !== null
                                    ? (parsed as Record<string, unknown>)
                                    : {}
                            const code =
                                typeof record.code === 'string'
                                    ? record.code
                                    : `HTTP_${String(status)}`
                            const message =
                                typeof record.message === 'string'
                                    ? redact(record.message, target.token)
                                    : `Runtime API answered ${String(status)}`
                            reject(
                                new ToolExecutionError(
                                    `RUNTIME_ERROR [${code}] ${message} (status ${String(status)})`
                                )
                            )
                        })
                    })
                    incoming.on('error', (error: Error) => {
                        finish(() => {
                            reject(
                                new RuntimeToolUnavailableError(
                                    'transport-error',
                                    `Runtime connection failed: ${redact(error.message, target.token)}`
                                )
                            )
                        })
                    })
                }
            )
        } catch (error) {
            finish(() => {
                reject(
                    new RuntimeToolUnavailableError(
                        'transport-error',
                        `Cannot call runtime socket ${target.socketPath}: ${error instanceof Error ? error.message : String(error)}`
                    )
                )
            })
            return
        }
        outgoing.on('error', (error: NodeJS.ErrnoException) => {
            finish(() => {
                reject(
                    new RuntimeToolUnavailableError(
                        error.code ?? 'transport-error',
                        `Cannot reach runtime socket ${target.socketPath}: ${error.code ?? 'error'} ${redact(error.message, target.token)}`
                    )
                )
            })
        })
        if (payload !== undefined) outgoing.end(payload)
        else outgoing.end()
    })
}

export const runtimeInfoTool: ToolDefinition = {
    name: 'runtime.info',
    title: 'Read local runtime protocol info',
    description:
        'Call GET /api/v1/meta on the local node-agent Unix socket (protocol range and advertised features). Returns a typed unavailable error when the runtime socket/token is absent; never fabricates a response.',
    inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    handler(_args, { config }) {
        return runtimeToolRequest(config, 'GET', '/api/v1/meta')
    },
}

export const runtimeWhoamiTool: ToolDefinition = {
    name: 'runtime.whoami',
    title: 'Read local runtime workload identity',
    description:
        'Call GET /api/v1/meta/whoami on the local node-agent Unix socket. Returns a typed unavailable error when the runtime socket/token is absent.',
    inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    handler(_args, { config }) {
        return runtimeToolRequest(config, 'GET', '/api/v1/meta/whoami')
    },
}

export const runtimeCallTool: ToolDefinition = {
    name: 'runtime.call',
    title: 'Call a local runtime debug procedure',
    description:
        'Call one runtime protocol procedure over the local node-agent Unix socket. Supports GET, POST and DELETE under /api/v1/ (or /v1/). Returns typed unavailable errors when the runtime socket/token is absent.',
    inputSchema: {
        type: 'object',
        properties: {
            method: {
                type: 'string',
                enum: ['GET', 'POST', 'DELETE'],
                description: 'HTTP method',
            },
            path: {
                type: 'string',
                description: 'Protocol path starting /api/v1/ or /v1/',
                minLength: 4,
                maxLength: 2048,
            },
            body: {
                type: 'object',
                description: 'Optional JSON request body',
                additionalProperties: true,
            },
        },
        required: ['method', 'path'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
    },
    handler(args, { config }) {
        const method = requiredString(args, 'method').toUpperCase()
        if (!['GET', 'POST', 'DELETE'].includes(method)) {
            throw new ToolInputError('method must be GET, POST or DELETE.')
        }
        const rawPath = requiredString(args, 'path')
        const path = rawPath.startsWith('/v1/') ? `/api${rawPath}` : rawPath
        if (!/^\/api\/v1\/[^\s]*$/u.test(path)) {
            throw new ToolInputError('path must start with /api/v1/ or /v1/.')
        }
        const body = args.body
        return runtimeToolRequest(config, method, path, body)
    },
}
