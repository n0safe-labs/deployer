import { Context, Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'

import {
    RUNTIME_APP_WEBHOOK_APP_PATH_DEFAULT,
    RUNTIME_APP_WEBHOOK_APP_PORT_DEFAULT,
    RUNTIME_APP_WEBHOOK_FORWARDED_BY,
    RUNTIME_APP_WEBHOOK_FORWARDED_BY_HEADER,
    RUNTIME_APP_WEBHOOK_EVENT_TYPE_HEADER,
    RUNTIME_APP_WEBHOOK_FORWARD_DEPENDENCY,
    RUNTIME_APP_WEBHOOK_FORWARD_MANUAL_PATH,
    RUNTIME_APP_WEBHOOK_FORWARD_REJECTED_CODE,
    RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_CODE,
    RUNTIME_APP_WEBHOOK_FORWARD_UNAVAILABLE_CODE,
    RUNTIME_APP_WEBHOOK_SIGNATURE_HEADER,
    resolveForwardAppPath,
    resolveForwardAppPort,
    resolveForwardUrlTemplate,
    sanitizeWebhookError,
} from './runtime-app.webhooks.rules'

export type WebhookForwardRefusalCode =
    | typeof RUNTIME_APP_WEBHOOK_FORWARD_UNAVAILABLE_CODE
    | typeof RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_CODE
    | typeof RUNTIME_APP_WEBHOOK_FORWARD_REJECTED_CODE

export type WebhookForwardRefusal = {
    readonly code: WebhookForwardRefusalCode
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
}

export type WebhookForwardEndpoint = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
}

export type WebhookForwardInput = {
    readonly endpoint: WebhookForwardEndpoint
    readonly headers: Readonly<Record<string, string>>
    readonly body: Buffer
    readonly eventType: string
    readonly deliveryId: string
    readonly timeoutMs: number
}

export type WebhookForwardSuccess = {
    readonly ok: true
    readonly statusCode: number
    readonly durationMs: number
}

export type WebhookForwardFailure = {
    readonly ok: false
    readonly refusal: WebhookForwardRefusal
    readonly statusCode?: number
    readonly durationMs: number
}

export type WebhookForwardResult = WebhookForwardSuccess | WebhookForwardFailure

export type RuntimeAppWebhookForwardPortShape = {
    readonly forward: (
        input: WebhookForwardInput
    ) => Promise<WebhookForwardResult>
}

function unavailable(
    message: string,
    durationMs: number
): WebhookForwardFailure {
    return {
        ok: false,
        refusal: {
            code: RUNTIME_APP_WEBHOOK_FORWARD_UNAVAILABLE_CODE,
            dependency: RUNTIME_APP_WEBHOOK_FORWARD_DEPENDENCY,
            manualPath: RUNTIME_APP_WEBHOOK_FORWARD_MANUAL_PATH,
            message: sanitizeWebhookError(message, 300),
        },
        durationMs,
    }
}

function rejected(
    message: string,
    durationMs: number,
    statusCode?: number
): WebhookForwardFailure {
    return {
        ok: false,
        refusal: {
            code: RUNTIME_APP_WEBHOOK_FORWARD_REJECTED_CODE,
            dependency: RUNTIME_APP_WEBHOOK_FORWARD_DEPENDENCY,
            manualPath: RUNTIME_APP_WEBHOOK_FORWARD_MANUAL_PATH,
            message: sanitizeWebhookError(message, 300),
        },
        ...(statusCode === undefined ? {} : { statusCode }),
        durationMs,
    }
}

function timedOut(durationMs: number): WebhookForwardFailure {
    return {
        ok: false,
        refusal: {
            code: RUNTIME_APP_WEBHOOK_FORWARD_TIMEOUT_CODE,
            dependency: RUNTIME_APP_WEBHOOK_FORWARD_DEPENDENCY,
            manualPath: RUNTIME_APP_WEBHOOK_FORWARD_MANUAL_PATH,
            message: 'Forwarding to the workload app timed out',
        },
        durationMs,
    }
}

export type WebhookForwardResolvedTarget =
    | { readonly ok: true; readonly url: string }
    | { readonly ok: false; readonly message: string }

export type WebhookForwardTargetResolver = (
    input: WebhookForwardInput
) => Promise<WebhookForwardResolvedTarget>

export type RuntimeAppWebhookForwardOptions = {
    readonly docker?: Pick<DockerEngineShape, 'containers'>
    readonly fetchImpl?: typeof fetch
    readonly resolveTarget?: WebhookForwardTargetResolver
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => number
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function extractContainerIp(
    inspect: unknown,
    serviceId: string
): string | null {
    const container = recordOf(inspect)
    const networkSettings = recordOf(container?.NetworkSettings)
    const networks = recordOf(networkSettings?.Networks)
    if (networks === null) return null
    const preferredName = `deployer-svc-${serviceId}`
    const preferred = recordOf(networks[preferredName])
    const preferredIp = preferred?.['IPAddress']
    if (typeof preferredIp === 'string' && preferredIp.trim() !== '') {
        return preferredIp.trim()
    }
    for (const candidate of Object.values(networks)) {
        const network = recordOf(candidate)
        const address = network?.['IPAddress']
        if (typeof address === 'string' && address.trim() !== '') {
            return address.trim()
        }
    }
    return null
}

function buildForwardUrl(
    template: string | null,
    values: {
        readonly host: string | null
        readonly port: number | null
        readonly path: string
        readonly serviceId: string
        readonly deploymentId: string
        readonly workloadId: string
    }
): string | null {
    if (template !== null) {
        if (
            /^https?:\/\//.test(template) &&
            !template.includes('{host}') &&
            !template.includes('{port}')
        ) {
            return template
        }
        if (values.host === null) return null
        const port = values.port
        if (port === null && template.includes('{port}')) return null
        const rendered = template
            .replaceAll('{host}', values.host)
            .replaceAll('{port}', port === null ? '' : String(port))
            .replaceAll('{path}', values.path)
            .replaceAll('{serviceId}', values.serviceId)
            .replaceAll('{deploymentId}', values.deploymentId)
            .replaceAll('{workloadId}', values.workloadId)
        try {
            return new URL(rendered).toString()
        } catch {
            return null
        }
    }
    if (values.host === null || values.port === null) return null
    try {
        return new URL(
            `http://${values.host}:${String(values.port)}${values.path}`
        ).toString()
    } catch {
        return null
    }
}

async function resolveContainerHost(
    input: WebhookForwardInput,
    docker: Pick<DockerEngineShape, 'containers'> | undefined
): Promise<
    | { readonly ok: true; readonly host: string }
    | { readonly ok: false; readonly message: string }
> {
    if (docker === undefined) {
        return {
            ok: false,
            message:
                'Docker engine is unavailable for workload container forward target resolution',
        }
    }
    try {
        const listed = await Effect.runPromise(
            docker.containers.list({
                all: false,
                filters: {
                    label: [
                        `deployer.service_id=${input.endpoint.serviceId}`,
                        `deployer.deployment_id=${input.endpoint.deploymentId}`,
                    ],
                },
            })
        )
        const matching = listed.filter((container) => {
            const labels =
                (container as { Labels?: Record<string, string> }).Labels ?? {}
            const serviceLabel = labels['deployer.service_id']
            const deploymentLabel = labels['deployer.deployment_id']
            if (serviceLabel !== undefined) {
                return (
                    serviceLabel === input.endpoint.serviceId &&
                    (deploymentLabel === undefined ||
                        deploymentLabel === input.endpoint.deploymentId)
                )
            }
            return true
        })
        let candidateId = matching[0]?.Id ?? null
        if (candidateId === null) {
            const byDeployment = await Effect.runPromise(
                docker.containers.listByDeployment(input.endpoint.deploymentId)
            )
            candidateId = byDeployment[0]?.id ?? null
        }
        if (candidateId === null) {
            return {
                ok: false,
                message:
                    'No running workload container matches this deployment on this node',
            }
        }
        const inspect = await Effect.runPromise(
            docker.containers.inspect(candidateId)
        )
        const address = extractContainerIp(inspect, input.endpoint.serviceId)
        if (address === null) {
            return {
                ok: false,
                message:
                    'Workload container has no reachable network address on the workload network',
            }
        }
        return { ok: true, host: address }
    } catch (cause) {
        return {
            ok: false,
            message: `Workload container resolution failed: ${sanitizeWebhookError(cause, 200)}`,
        }
    }
}

/** Live forward port: Docker container resolve + raw HTTP POST with timeout. */
export class WebhookForwardLive implements RuntimeAppWebhookForwardPortShape {
    private readonly docker: Pick<DockerEngineShape, 'containers'> | undefined
    private readonly fetchImpl: typeof fetch
    private readonly resolveTarget: WebhookForwardTargetResolver | undefined
    private readonly env: Readonly<Record<string, string | undefined>>
    private readonly now: () => number

    constructor(options: RuntimeAppWebhookForwardOptions = {}) {
        this.docker = options.docker
        this.fetchImpl = options.fetchImpl ?? fetch
        this.resolveTarget = options.resolveTarget
        this.env = options.env ?? process.env
        this.now = options.now ?? (() => Date.now())
    }

    private async resolveUrl(
        input: WebhookForwardInput
    ): Promise<WebhookForwardResolvedTarget> {
        if (this.resolveTarget !== undefined) {
            return this.resolveTarget(input)
        }
        const template = resolveForwardUrlTemplate(this.env)
        const path = resolveForwardAppPath(this.env)
        const port = resolveForwardAppPort(this.env)
        const needsHost =
            template === null ||
            template.includes('{host}') ||
            template.includes('{port}')
        if (
            port === null &&
            (template === null || template.includes('{port}'))
        ) {
            return {
                ok: false,
                message:
                    'RUNTIME_APP_WEBHOOK_APP_PORT is invalid; expected 1-65535',
            }
        }
        let host: string | null = null
        if (needsHost) {
            const resolvedHost = await resolveContainerHost(input, this.docker)
            if (!resolvedHost.ok) return resolvedHost
            host = resolvedHost.host
        }
        const url = buildForwardUrl(template, {
            host,
            port,
            path,
            serviceId: input.endpoint.serviceId,
            deploymentId: input.endpoint.deploymentId,
            workloadId: input.endpoint.workloadId,
        })
        if (url === null) {
            return {
                ok: false,
                message:
                    'Workload forward target URL could not be resolved from Docker/container network settings',
            }
        }
        return { ok: true, url }
    }

    async forward(input: WebhookForwardInput): Promise<WebhookForwardResult> {
        const startedAt = this.now()
        let target: WebhookForwardResolvedTarget
        try {
            target = await this.resolveUrl(input)
        } catch (cause) {
            return unavailable(
                `Workload forward target resolution failed: ${sanitizeWebhookError(cause, 200)}`,
                Math.max(0, this.now() - startedAt)
            )
        }
        if (!target.ok) {
            return unavailable(
                target.message,
                Math.max(0, this.now() - startedAt)
            )
        }
        const timeoutMs = Math.max(
            1,
            Math.min(60_000, Math.floor(input.timeoutMs || 1))
        )
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        const headers: Record<string, string> = {}
        for (const [key, value] of Object.entries(input.headers)) {
            const lower = key.toLowerCase()
            if (
                lower === 'content-type' ||
                lower === 'user-agent' ||
                lower === 'x-deployer-event' ||
                lower === 'x-deployer-event-type' ||
                lower === 'x-deployer-delivery-id' ||
                lower === 'x-deployer-signature' ||
                lower === 'idempotency-key'
            ) {
                headers[lower] = value
            }
        }
        headers['content-type'] =
            headers['content-type'] ?? 'application/octet-stream'
        headers['x-deployer-delivery-id'] = input.deliveryId
        headers['x-deployer-webhook-id'] = input.deliveryId
        headers[RUNTIME_APP_WEBHOOK_FORWARDED_BY_HEADER] =
            RUNTIME_APP_WEBHOOK_FORWARDED_BY
        headers['x-deployer-event'] = input.eventType
        headers[RUNTIME_APP_WEBHOOK_EVENT_TYPE_HEADER] = input.eventType
        try {
            const response = await this.fetchImpl(target.url, {
                method: 'POST',
                headers,
                body: input.body,
                signal: controller.signal,
                redirect: 'manual',
            })
            const durationMs = Math.max(0, this.now() - startedAt)
            // Drain/cancel the body so sockets do not leak; response body is never
            // persisted or included in errors.
            try {
                await response.body?.cancel()
            } catch {
                // ignore body cancel failures
            }
            if (
                !Number.isInteger(response.status) ||
                response.status < 100 ||
                response.status > 599
            ) {
                return rejected(
                    'Workload app returned an invalid HTTP status',
                    durationMs
                )
            }
            return { ok: true, statusCode: response.status, durationMs }
        } catch (cause) {
            const durationMs = Math.max(0, this.now() - startedAt)
            if (
                controller.signal.aborted ||
                (cause instanceof Error && cause.name === 'AbortError')
            ) {
                return timedOut(durationMs)
            }
            return unavailable(
                `Workload app forward request failed: ${sanitizeWebhookError(cause, 200)}`,
                durationMs
            )
        } finally {
            clearTimeout(timer)
        }
    }
}

export type RuntimeAppWebhookForwardPortOptions =
    RuntimeAppWebhookForwardOptions

/** Effect service port for forwarding a public inbound webhook to the app workload. */
export class RuntimeAppWebhookForwardPort extends Context.Service<
    RuntimeAppWebhookForwardPort,
    RuntimeAppWebhookForwardPortShape
>()('runtime/RuntimeAppWebhookForwardPort') {
    static readonly live = WebhookForwardLive
}

export function liveRuntimeAppWebhookForwardPort(
    options: RuntimeAppWebhookForwardOptions = {}
): RuntimeAppWebhookForwardPortShape {
    return new WebhookForwardLive(options)
}

export const WEBHOOK_FORWARD_DEFAULTS = {
    appPort: RUNTIME_APP_WEBHOOK_APP_PORT_DEFAULT,
    appPath: RUNTIME_APP_WEBHOOK_APP_PATH_DEFAULT,
} as const
