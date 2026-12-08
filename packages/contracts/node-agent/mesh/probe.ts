import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * A probe that runs where the service runs.
 *
 * The fleet's public monitor can only see a service through its published
 * route. A private service has no such route: the only honest way to ask it is
 * from inside its container, on the node that owns it. This procedure is that
 * boundary. The caller names the platform service (a UUID), never a host or a
 * command line; the agent selects the container from its own Docker engine and
 * answers one verdict.
 *
 * Three modes, because that is what the declaration can express:
 *   - `health` reads the Docker healthcheck Docker already runs (the same probe
 *     the deploy gate uses), so no shell is involved at all;
 *   - `http` runs a fixed curl/wget probe INSIDE the container against a
 *     container-local URL, for an image without a healthcheck;
 *   - `command` runs the operator's declared `health_check_command`, bounded by
 *     a timeout.
 *
 * The response carries no stdout, stderr or body. A command that prints a
 * secret must not turn the probe store into a leak.
 */
export const nodeProbeModeSchema = z.enum(['health', 'http', 'command'])
export type NodeProbeMode = z.output<typeof nodeProbeModeSchema>

export const nodeProbeMethodSchema = z.enum(['GET', 'HEAD', 'POST'])
export type NodeProbeMethod = z.output<typeof nodeProbeMethodSchema>

export const nodeProbeInputSchema = z
    .object({
        /**
         * The agent node id to ask. Omitted means this agent; another id is
         * forwarded by the local agent to that node's agent, which never leaves
         * its own node.
         */
        node: z.string().min(1).max(256).optional(),
        /** The platform service whose container is selected by `deployer.service_id`. */
        serviceId: z.uuid(),
        /** The environment label, when the caller knows it; narrows the selector. */
        environment: z.string().min(1).max(253).optional(),
        mode: nodeProbeModeSchema,
        /** `http` mode: a container-local URL (loopback, private address or service name). */
        url: z.string().min(1).max(2_048).optional(),
        method: nodeProbeMethodSchema.default('GET'),
        expectedStatus: z
            .number()
            .int()
            .min(100)
            .max(599)
            .nullable()
            .default(null),
        expectedText: z.string().min(1).max(1_024).nullable().default(null),
        /** `command` mode: the declared healthcheck command. */
        command: z.string().min(1).max(4_096).optional(),
        timeoutSeconds: z.number().int().min(1).max(30).default(10),
    })
    .superRefine((value, ctx) => {
        if (value.mode === 'http' && value.url === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['url'],
                message: 'an http probe needs a url',
            })
        }
        if (value.mode === 'command' && value.command === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['command'],
                message: 'a command probe needs a command',
            })
        }
    })
export type NodeProbeInput = z.output<typeof nodeProbeInputSchema>

/**
 * `found: false` means the selected container is not on the node that answered.
 * It is not a failure of the service: a call with no `node` may ask another
 * peer before concluding that nobody runs it.
 */
export const nodeProbeOutputSchema = z.object({
    found: z.boolean(),
    /** The agent that answered, so the caller can name the node in its history. */
    nodeId: z.string(),
    container: z.string().nullable(),
    healthy: z.boolean(),
    status: z.enum(['healthy', 'unhealthy', 'starting', 'unknown']),
    /** One safe category: never command output, a URL body or a secret. */
    message: z.string(),
    latencyMs: z.number().int().nonnegative().nullable(),
    httpStatus: z.number().int().nullable(),
    /** The command probe's exit status; null for inspect and transport failures. */
    exitCode: z.number().int().nullable(),
})
export type NodeProbeOutput = z.output<typeof nodeProbeOutputSchema>

const nodeProbeOps = standard.zod(nodeProbeInputSchema, 'nodeProbe')

export const nodeProbeExecContract = nodeProbeOps
    .create()
    .path('/exec')
    .input((b) => b.body(nodeProbeInputSchema))
    .output(nodeProbeOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** A node's in-container probe. Internal: never composed into the public BFF router. */
export const meshProbeContract = oc
    .meta(openapi({ tags: ['Mesh probe'], prefix: '/probe' }))
    .router({
        exec: nodeProbeExecContract,
    })

export type MeshProbeContract = typeof meshProbeContract
