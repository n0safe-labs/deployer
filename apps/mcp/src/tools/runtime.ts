import { lstatSync, readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'

import {
    approvalBindingFor,
    sameApprovalBinding,
} from '../lib/approval-binding'
import {
    APPROVAL_PATH,
    requestActionApproval,
    requireActionApproval,
} from '../lib/approval-flow'
import { planHashFor, type BffWrite } from '../lib/plans'

import { optionalBoolean, optionalId, requiredString } from './args'
import { ToolExecutionError, ToolInputError } from './types'

import type { ToolDefinition } from './types'
import type { McpConfig } from '../config/config'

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
    title: 'Plan or call a local runtime debug procedure',
    description:
        'Call one runtime protocol procedure over the local node-agent Unix socket. GET stays a direct read. POST and DELETE are two-phase and action-bound-approved: without approve the call returns a plan (no runtime request is sent) and asks the BFF to create a pending approval request; a different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool). After they approve, call again with approve: true and the same planHash to consume the approval and run the call once. approve: true alone does not call the runtime. Supports GET, POST and DELETE under /api/v1/ (or /v1/). Returns typed unavailable errors when the runtime socket/token is absent.',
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
            approve: {
                type: 'boolean',
                description:
                    'For POST/DELETE: set true only to execute the plan named by planHash after a different human approved it. Omit it (or set false) to receive a plan.',
            },
            planHash: {
                type: 'string',
                description:
                    'For POST/DELETE: the planHash returned by the plan call. Required with approve: true; no runtime call is made without it.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['method', 'path'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
    },
    async handler(args, context) {
        const method = requiredString(args, 'method').toUpperCase()
        if (!['GET', 'POST', 'DELETE'].includes(method)) {
            throw new ToolInputError('method must be GET, POST or DELETE.')
        }
        const rawPath = requiredString(args, 'path')
        const path = rawPath.startsWith('/v1/') ? `/api${rawPath}` : rawPath
        if (!/^\/api\/v1\/[^\s]*$/u.test(path)) {
            throw new ToolInputError('path must start with /api/v1/ or /v1/.')
        }
        const rawBody = args.body
        if (
            rawBody !== undefined &&
            (typeof rawBody !== 'object' ||
                rawBody === null ||
                Array.isArray(rawBody))
        ) {
            throw new ToolInputError('body must be a JSON object.')
        }
        const approve = optionalBoolean(args, 'approve')
        const suppliedHash = optionalId(args, 'planHash')

        if (method === 'GET') {
            if (approve === true || suppliedHash !== undefined) {
                throw new ToolInputError(
                    'approve and planHash only apply to POST or DELETE runtime calls. GET is a direct read.'
                )
            }
            return runtimeToolRequest(context.config, method, path, rawBody)
        }

        const action: Record<string, unknown> = {
            method,
            path,
            ...(rawBody === undefined ? {} : { body: rawBody }),
        }

        if (approve === true) {
            if (suppliedHash === undefined) {
                throw new ToolInputError(
                    'approve: true requires the planHash returned by the plan call. No runtime call was made.'
                )
            }
            const expected = planHashFor('runtime.call', action)
            const peek = context.plans.peek(
                suppliedHash,
                expected,
                'runtime.call'
            )
            if (!peek.ok) {
                throw new ToolExecutionError(runtimePlanRefusal(peek.reason))
            }
            const binding = approvalBindingFor('runtime.call', action)
            if (!sameApprovalBinding(peek.plan.approval, binding)) {
                throw new ToolExecutionError(
                    'The stored plan approval binding does not match the current action. Re-run the plan and execute with the exact original arguments. No runtime call was made.'
                )
            }
            await requireActionApproval(context, binding)
            const lookup = context.plans.take(
                suppliedHash,
                expected,
                'runtime.call'
            )
            if (!lookup.ok) {
                throw new ToolExecutionError(runtimePlanRefusal(lookup.reason))
            }
            const result = await runtimeToolRequest(
                context.config,
                method,
                path,
                rawBody
            )
            return {
                mode: 'executed',
                tool: 'runtime.call',
                planHash: lookup.plan.planHash,
                summary: lookup.plan.summary,
                target: lookup.plan.target,
                request: lookup.plan.request,
                result,
            }
        }

        if (suppliedHash !== undefined) {
            throw new ToolInputError(
                'planHash is only accepted with approve: true. Call without approve to create a plan, or pass approve: true and the planHash to execute it. No runtime call was made.'
            )
        }

        const summary = `Call runtime ${method} ${path}.`
        const target = {
            method,
            path,
            hasBody: rawBody !== undefined,
        }
        const request: BffWrite = {
            procedure: 'runtime.call',
            method: method === 'DELETE' ? 'DELETE' : 'POST',
            path,
            body:
                rawBody === undefined
                    ? {}
                    : (rawBody as Readonly<Record<string, unknown>>),
        }
        const approval = await requestActionApproval(context, {
            tool: 'runtime.call',
            action,
            summary,
        })
        const plan = context.plans.create({
            tool: 'runtime.call',
            action,
            summary,
            target,
            request,
            approval,
        })
        const expiresAt = new Date(plan.expiresAt).toISOString()
        return {
            mode: 'plan',
            tool: 'runtime.call',
            summary: plan.summary,
            target: plan.target,
            request: plan.request,
            planHash: plan.planHash,
            approval: {
                actionType: plan.approval.actionType,
                actionId: plan.approval.actionId,
                resourceHash: plan.approval.resourceHash,
                actionHash: plan.approval.actionHash,
                requestId: plan.approval.requestId,
                status: 'pending',
                approvalPath: APPROVAL_PATH,
            },
            createdAt: new Date(plan.createdAt).toISOString(),
            expiresAt,
            expiresInSeconds: Math.round(
                (plan.expiresAt - plan.createdAt) / 1_000
            ),
            next: `No runtime call was made. This action needs approval by a different human in the dashboard (${APPROVAL_PATH}); the MCP server has no approve/decide tool. After they approve the exact action with their passkey, call runtime.call again with approve: true and planHash: "${plan.planHash}" before ${expiresAt}. approve: true alone does not call the runtime.`,
        }
    },
}

function runtimePlanRefusal(
    reason: 'missing' | 'expired' | 'mismatch'
): string {
    switch (reason) {
        case 'expired':
            return 'This runtime call plan expired. Call runtime.call without approve to create a new plan. No runtime call was made.'
        case 'mismatch':
            return 'This planHash does not match the runtime call and arguments. Re-run the plan and execute with the exact original arguments. No runtime call was made.'
        case 'missing':
            return 'No active runtime call plan matches this planHash. Plans are kept in memory only, are single-use and expire quickly; call runtime.call without approve to create a new plan. No runtime call was made.'
    }
}
