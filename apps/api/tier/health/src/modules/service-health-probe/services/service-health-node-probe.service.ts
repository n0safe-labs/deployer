import { Context, Duration, Effect } from 'effect'
import z from 'zod/v4'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { nodeAgentLink } from '@deployer/mesh-client'

import type { ServiceHealthContainerProbe } from '../service-health.model'
import type { ClientContext, ClientLink } from '@orpc/client'

/**
 * The probe runner's one door to an in-container probe.
 *
 * The health service holds the link to the agent of the node it runs on. The agent is
 * the one that owns a Docker engine; it selects the service's container and either
 * reads Docker's healthcheck or executes the declared probe. This port keeps
 * that transport out of the sweep: a spec hands it a link, production opens the
 * node socket.
 *
 * A missing agent is not a failure of the service. `found: false` with a null
 * node says the private lane is unavailable, and the sweep writes no row rather
 * than inventing an unhealthy service.
 */

const outputSchema = z.object({
    found: z.boolean(),
    nodeId: z.string(),
    container: z.string().nullable(),
    healthy: z.boolean(),
    status: z.enum(['healthy', 'unhealthy', 'starting', 'unknown']),
    message: z.string(),
    latencyMs: z.number().int().nonnegative().nullable(),
    httpStatus: z.number().int().nullable(),
    exitCode: z.number().int().nullable(),
})

export type ServiceHealthContainerProbeResult = z.output<typeof outputSchema>

export type ServiceHealthContainerProbeInput = {
    readonly serviceId: string
    readonly environment: string | null
    readonly probe: ServiceHealthContainerProbe
    readonly url: string | null
    readonly command: string | null
    readonly method: 'GET' | 'HEAD' | 'POST'
    readonly expectedStatus: number | null
    readonly expectedText: string | null
    readonly timeoutMs: number
}

export type ServiceHealthNodeProbeShape = {
    readonly probe: (
        input: ServiceHealthContainerProbeInput
    ) => Effect.Effect<ServiceHealthContainerProbeResult>
}

const UNAVAILABLE: ServiceHealthContainerProbeResult = {
    found: false,
    nodeId: '',
    container: null,
    healthy: false,
    status: 'unknown',
    message: 'no node agent is reachable from this process',
    latencyMs: null,
    httpStatus: null,
    exitCode: null,
}

/** The call the agent's `probe.exec` procedure receives. */
function payloadOf(
    input: ServiceHealthContainerProbeInput
): Record<string, unknown> {
    return {
        serviceId: input.serviceId,
        ...(input.environment === null
            ? {}
            : { environment: input.environment }),
        mode: input.probe,
        ...(input.url === null ? {} : { url: input.url }),
        ...(input.command === null ? {} : { command: input.command }),
        method: input.method,
        expectedStatus: input.expectedStatus,
        expectedText: input.expectedText,
        timeoutSeconds: Math.max(
            1,
            Math.min(30, Math.ceil(input.timeoutMs / 1_000))
        ),
    }
}

export class ServiceHealthNodeProbe extends Context.Service<
    ServiceHealthNodeProbe,
    ServiceHealthNodeProbeShape
>()('health/ServiceHealthNodeProbe') {
    static readonly live = class ServiceHealthNodeProbeImpl implements ServiceHealthNodeProbeShape {
        constructor(
            private readonly link: () =>
                ClientLink<ClientContext> | undefined = () => nodeAgentLink()
        ) {}

        probe(
            input: ServiceHealthContainerProbeInput
        ): ReturnType<ServiceHealthNodeProbeShape['probe']> {
            const link = this.link()
            if (link === undefined) return Effect.succeed(UNAVAILABLE)
            const timeoutMs = Math.max(1_000, input.timeoutMs)
            return fromAbortable(
                () =>
                    link.call(['probe', 'exec'], payloadOf(input), {
                        context: {},
                    }),
                (error) => error
            ).pipe(
                Effect.timeoutOption(Duration.millis(timeoutMs)),
                Effect.match({
                    onFailure: () => ({
                        ...UNAVAILABLE,
                        message: 'the node agent did not answer',
                    }),
                    onSuccess: (answer) => {
                        const value = optionValue(answer)
                        if (value === null) {
                            return {
                                ...UNAVAILABLE,
                                message:
                                    'the node agent did not answer in time',
                            }
                        }
                        const parsed = outputSchema.safeParse(value)
                        return parsed.success
                            ? parsed.data
                            : {
                                  ...UNAVAILABLE,
                                  message:
                                      'the node agent gave an answer this version does not understand',
                              }
                    },
                })
            )
        }
    }
}

/** `Effect.timeoutOption` wraps the value; the agent's answer may be a plain object. */
function optionValue(value: unknown): unknown {
    if (typeof value === 'object' && value !== null && '_tag' in value) {
        const option = value as {
            readonly _tag?: unknown
            readonly value?: unknown
        }
        if (option._tag === 'Some') return option.value
        if (option._tag === 'None') return null
    }
    return value
}
