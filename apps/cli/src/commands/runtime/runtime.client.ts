import { lstatSync, readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'

import { CliError } from '../../runtime/output-errors/errors'

export const DEFAULT_RUNTIME_SOCKET = '/run/deployer-runtime/runtime.sock'
export const DEFAULT_RUNTIME_TOKEN_FILE = '/run/deployer-runtime-token/token'
export const RUNTIME_PROTOCOL_VERSION = 1

export type RuntimeCliOptions = {
    readonly socket?: string | undefined
    readonly token?: string | undefined
    readonly tokenFile?: string | undefined
    readonly timeoutMs?: number | undefined
}

export type RuntimeResponse = {
    readonly status: number
    readonly headers: Readonly<Record<string, string>>
    readonly body: unknown
    readonly text: string
}

function defined(value: string | undefined): string | undefined {
    if (value === undefined) return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

export function readRuntimeTokenFile(path: string): string | undefined {
    try {
        const token = readFileSync(path, 'utf8').trim()
        return token === '' ? undefined : token
    } catch {
        return undefined
    }
}

export function resolveRuntimeTarget(
    options: RuntimeCliOptions,
    env: NodeJS.ProcessEnv = process.env
): {
    readonly socketPath: string
    readonly token: string
    readonly timeoutMs: number
} {
    const socketPath =
        defined(options.socket) ??
        defined(env.DEPLOYER_RUNTIME_SOCKET) ??
        DEFAULT_RUNTIME_SOCKET
    const tokenFile =
        defined(options.tokenFile) ??
        defined(env.DEPLOYER_RUNTIME_TOKEN_FILE) ??
        DEFAULT_RUNTIME_TOKEN_FILE
    const token =
        defined(options.token) ??
        readRuntimeTokenFile(tokenFile) ??
        defined(env.DEPLOYER_RUNTIME_TOKEN)
    const timeoutMs = options.timeoutMs ?? 30_000
    return { socketPath, token: token ?? '', timeoutMs }
}

export class RuntimeUnavailableError extends CliError {
    constructor(
        public readonly reasonCode: string,
        message: string,
        hint?: string
    ) {
        super({
            code: 'RUNTIME_UNAVAILABLE',
            exitCode: 2,
            reason: message,
            details: { reason: reasonCode },
            ...(hint === undefined ? {} : { hint }),
        })
    }
}

function socketExists(path: string): boolean {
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

function parseErrorBody(
    status: number,
    bodyText: string,
    token: string
): {
    code?: string
    message?: string
    reason?: string
    details?: unknown
    requestId?: string
} {
    try {
        const parsed: unknown = JSON.parse(bodyText)
        if (typeof parsed === 'object' && parsed !== null) {
            const record = parsed as Record<string, unknown>
            const code =
                typeof record.code === 'string' ? record.code : undefined
            const message =
                typeof record.message === 'string'
                    ? redact(record.message, token)
                    : undefined
            const reason =
                typeof record.reason === 'string' ? record.reason : undefined
            const requestId =
                typeof record.requestId === 'string'
                    ? record.requestId
                    : undefined
            const details = record.details
            return {
                ...(code === undefined ? {} : { code }),
                ...(message === undefined ? {} : { message }),
                ...(reason === undefined ? {} : { reason }),
                ...(requestId === undefined ? {} : { requestId }),
                ...(details === undefined ? {} : { details }),
            }
        }
    } catch {
        // fall through to text handling
    }
    return { message: redact(bodyText.trim().slice(0, 500), token) }
}

/**
 * One authenticated debug call to the local node-agent Unix socket. Missing
 * socket/token and transport failures are typed RUNTIME_UNAVAILABLE (exit 2);
 * an HTTP refusal carries the canonical error code/message (exit 1).
 */
export async function runtimeRequest(
    options: RuntimeCliOptions,
    method: string,
    path: string,
    body?: unknown,
    env: NodeJS.ProcessEnv = process.env
): Promise<RuntimeResponse> {
    const target = resolveRuntimeTarget(options, env)
    if (!socketExists(target.socketPath)) {
        throw new RuntimeUnavailableError(
            'missing-socket',
            `Runtime socket ${target.socketPath} is unavailable (missing or not a Unix socket).`,
            'Run inside a deployed workload or pass --socket, or set DEPLOYER_RUNTIME_SOCKET.'
        )
    }
    if (target.token === '') {
        throw new RuntimeUnavailableError(
            'missing-token',
            `No runtime workload token: set DEPLOYER_RUNTIME_TOKEN, pass --token/--token-file, or mount ${options.tokenFile ?? env.DEPLOYER_RUNTIME_TOKEN_FILE ?? DEFAULT_RUNTIME_TOKEN_FILE}.`,
            'Mount the node agent token file or provide DEPLOYER_RUNTIME_TOKEN.'
        )
    }
    const normalizedPath = path.startsWith('/v1/') ? `/api${path}` : path
    const payload =
        body === undefined
            ? undefined
            : Buffer.from(
                  typeof body === 'string' ? body : JSON.stringify(body),
                  'utf8'
              )
    const headers: Record<string, string> = {
        authorization: `Bearer ${target.token}`,
        'x-deployer-runtime-version': String(RUNTIME_PROTOCOL_VERSION),
        accept: 'application/json',
    }
    if (payload !== undefined) {
        headers['content-type'] = 'application/json'
        headers['content-length'] = String(payload.byteLength)
    }
    return await new Promise<RuntimeResponse>((resolve, reject) => {
        let settled = false
        const timerRef: { timeout?: ReturnType<typeof setTimeout> } = {}
        const finish = (callback: () => void): void => {
            if (settled) return
            settled = true
            if (timerRef.timeout !== undefined) clearTimeout(timerRef.timeout)
            callback()
        }
        let outgoing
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
                        const bodyBuffer = Buffer.concat(chunks)
                        const text = bodyBuffer.toString('utf8')
                        const responseHeaders: Record<string, string> = {}
                        for (const [key, value] of Object.entries(
                            incoming.headers
                        )) {
                            if (typeof value === 'string') {
                                responseHeaders[key.toLowerCase()] = value
                            } else if (Array.isArray(value)) {
                                responseHeaders[key.toLowerCase()] =
                                    value.join(', ')
                            }
                        }
                        let parsed: unknown = undefined
                        if (text.length > 0) {
                            try {
                                parsed = JSON.parse(text) as unknown
                            } catch {
                                parsed = text
                            }
                        }
                        const status = incoming.statusCode ?? 0
                        finish(() => {
                            if (status >= 200 && status < 300) {
                                resolve({
                                    status,
                                    headers: responseHeaders,
                                    body: parsed,
                                    text,
                                })
                                return
                            }
                            const errorBody = parseErrorBody(
                                status,
                                text,
                                target.token
                            )
                            reject(
                                new CliError({
                                    code: 'RUNTIME_HTTP_ERROR',
                                    exitCode: 1,
                                    reason: `${errorBody.code ?? `HTTP_${String(status)}`}: ${errorBody.message ?? `Runtime API answered ${String(status)}`}`,
                                    details: {
                                        status,
                                        ...errorBody,
                                    },
                                })
                            )
                        })
                    })
                    incoming.on('error', (error: Error) => {
                        finish(() => {
                            reject(
                                new RuntimeUnavailableError(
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
                    new RuntimeUnavailableError(
                        'transport-error',
                        `Cannot call runtime socket ${target.socketPath}: ${error instanceof Error ? error.message : String(error)}`
                    )
                )
            })
            return
        }
        const timeout = setTimeout(() => {
            outgoing.destroy()
            finish(() => {
                reject(
                    new RuntimeUnavailableError(
                        'timeout',
                        `Runtime call ${method.toUpperCase()} ${normalizedPath} exceeded ${String(target.timeoutMs)}ms.`
                    )
                )
            })
        }, target.timeoutMs)
        timerRef.timeout = timeout
        timeout.unref()
        outgoing.on('error', (error: NodeJS.ErrnoException) => {
            finish(() => {
                reject(
                    new RuntimeUnavailableError(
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

export function normalizeRuntimePath(path: string): string | undefined {
    const candidate = path.startsWith('/v1/') ? `/api${path}` : path
    if (!/^\/api\/v1\/[^\s]*$/u.test(candidate)) return undefined
    return candidate
}

export function parseJsonBody(value: string): unknown {
    return JSON.parse(value) as unknown
}
