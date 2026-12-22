import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Node-agent engine capability broker (admin door only).
 *
 * The broker owns the Docker socket. Callers ask for one allowlisted
 * capability + verb, never a raw Docker spec, and never carry their own grant
 * or caller identity. The transport/admin door supplies the caller identity
 * out of band; every request here is strict and bounded.
 */

export const ENGINE_BROKER_CAPABILITIES = [
    'containers.read',
    'containers.lifecycle',
    'containers.exec',
    'containers.logs',
    'images.read',
    'images.pull',
    'networks.read',
    'swarm.read',
] as const

export const engineBrokerCapabilitySchema = z.enum(ENGINE_BROKER_CAPABILITIES)
export type EngineBrokerCapability = z.output<
    typeof engineBrokerCapabilitySchema
>

export const ENGINE_BROKER_VERBS = [
    'inspectContainer',
    'listContainers',
    'logs',
    'exec',
    'createContainer',
    'startContainer',
    'removeContainer',
    'imageExists',
    'pullImage',
    'networkExists',
    'listNetworks',
    'swarmNodeId',
    'listServices',
    'listTasks',
] as const

export const engineBrokerVerbSchema = z.enum(ENGINE_BROKER_VERBS)
export type EngineBrokerVerb = z.output<typeof engineBrokerVerbSchema>

export const ENGINE_BROKER_REFUSAL_CODES = [
    'capability_denied',
    'unknown_verb',
    'unsupported_verb',
    'invalid_request',
    'store_unavailable',
    'broker_not_configured',
    'engine_unavailable',
] as const

export const engineBrokerRefusalCodeSchema = z.enum(ENGINE_BROKER_REFUSAL_CODES)
export type EngineBrokerRefusalCode = z.output<
    typeof engineBrokerRefusalCodeSchema
>

export const ENGINE_BROKER_EXEC_ALLOWLIST = [
    ['id'],
    ['hostname'],
    ['uname', '-a'],
    ['uname', '-s'],
    ['uname', '-r'],
    ['node', '--version'],
    ['cat', '/etc/os-release'],
] as const

export function isAllowlistedEngineBrokerCommand(
    command: readonly string[]
): boolean {
    return ENGINE_BROKER_EXEC_ALLOWLIST.some(
        (allowed) =>
            allowed.length === command.length &&
            allowed.every((arg, index) => command[index] === arg)
    )
}

const resourceNameSchema = z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)

const digestImageSchema = z
    .string()
    .min(1)
    .max(700)
    .regex(/^[^\s@]+@sha256:[0-9a-f]{64}$/)

const containerCreateCommandSchema = z
    .array(z.string().min(1).max(4096))
    .min(1)
    .max(64)
    .refine((command) => (command[0] ?? '').trim().length > 0, {
        message: 'Container command must be non-empty',
    })

const commandEnvKeySchema = z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)

const commandEnvSchema = z
    .record(commandEnvKeySchema, z.string().max(8192))
    .refine((value) => Object.keys(value).length <= 64, {
        message: 'At most 64 environment entries are allowed',
    })

const labelsSchema = z
    .record(z.string().min(1).max(256), z.string().max(2048))
    .refine((value) => Object.keys(value).length <= 32, {
        message: 'At most 32 labels are allowed',
    })

const networkModeSchema = z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/)
    .refine((value) => !['host', 'bridge', 'default'].includes(value), {
        message: 'Unsafe network mode',
    })

const execCommandSchema = z
    .array(
        z
            .string()
            .min(1)
            .max(256)
            .regex(/^[A-Za-z0-9_./:@%+=,-]+$/)
    )
    .min(1)
    .max(8)
    .refine((command) => isAllowlistedEngineBrokerCommand(command), {
        message: 'Exec command is not allowlisted',
    })

const userSchema = z
    .object({
        uid: z.number().int().min(1).max(2_147_483_647),
        gid: z.number().int().min(1).max(2_147_483_647),
    })
    .strict()

const inspectContainerRequestSchema = z
    .object({
        capability: z.literal('containers.read'),
        verb: z.literal('inspectContainer'),
        name: resourceNameSchema,
    })
    .strict()

const listContainersRequestSchema = z
    .object({
        capability: z.literal('containers.read'),
        verb: z.literal('listContainers'),
    })
    .strict()

const logsRequestSchema = z
    .object({
        capability: z.literal('containers.logs'),
        verb: z.literal('logs'),
        idOrName: resourceNameSchema,
        tail: z.number().int().min(1).max(1_000).optional(),
        sinceSeconds: z.number().int().min(0).max(2_147_483_647).optional(),
        timestamps: z.boolean().optional(),
        maxBytes: z.number().int().min(1).max(65_536).optional(),
    })
    .strict()

const execRequestSchema = z
    .object({
        capability: z.literal('containers.exec'),
        verb: z.literal('exec'),
        idOrName: resourceNameSchema,
        command: execCommandSchema,
        timeoutMs: z.number().int().min(100).max(30_000).optional(),
        maxOutputBytes: z.number().int().min(1).max(16_384).optional(),
    })
    .strict()

const createContainerRequestSchema = z
    .object({
        capability: z.literal('containers.lifecycle'),
        verb: z.literal('createContainer'),
        name: resourceNameSchema,
        image: digestImageSchema,
        command: containerCreateCommandSchema,
        env: commandEnvSchema.optional(),
        labels: labelsSchema.optional(),
        user: userSchema,
        networkMode: networkModeSchema.optional(),
        pidsLimit: z.number().int().min(1).max(65_536),
        memoryBytes: z.number().int().min(1).max(1_099_511_627_776),
        nanoCpus: z.number().int().min(1).max(64_000_000_000),
    })
    .strict()

const startContainerRequestSchema = z
    .object({
        capability: z.literal('containers.lifecycle'),
        verb: z.literal('startContainer'),
        id: resourceNameSchema,
    })
    .strict()

const removeContainerRequestSchema = z
    .object({
        capability: z.literal('containers.lifecycle'),
        verb: z.literal('removeContainer'),
        id: resourceNameSchema,
    })
    .strict()

const imageExistsRequestSchema = z
    .object({
        capability: z.literal('images.read'),
        verb: z.literal('imageExists'),
        image: digestImageSchema,
    })
    .strict()

const pullImageRequestSchema = z
    .object({
        capability: z.literal('images.pull'),
        verb: z.literal('pullImage'),
        image: digestImageSchema,
    })
    .strict()

const networkExistsRequestSchema = z
    .object({
        capability: z.literal('networks.read'),
        verb: z.literal('networkExists'),
        name: resourceNameSchema,
    })
    .strict()

const listNetworksRequestSchema = z
    .object({
        capability: z.literal('networks.read'),
        verb: z.literal('listNetworks'),
    })
    .strict()

const swarmNodeIdRequestSchema = z
    .object({
        capability: z.literal('swarm.read'),
        verb: z.literal('swarmNodeId'),
    })
    .strict()

const listServicesRequestSchema = z
    .object({
        capability: z.literal('swarm.read'),
        verb: z.literal('listServices'),
    })
    .strict()

const listTasksRequestSchema = z
    .object({
        capability: z.literal('swarm.read'),
        verb: z.literal('listTasks'),
        service: resourceNameSchema.optional(),
    })
    .strict()

export const engineBrokerRequestSchema = z.discriminatedUnion('verb', [
    inspectContainerRequestSchema,
    listContainersRequestSchema,
    logsRequestSchema,
    execRequestSchema,
    createContainerRequestSchema,
    startContainerRequestSchema,
    removeContainerRequestSchema,
    imageExistsRequestSchema,
    pullImageRequestSchema,
    networkExistsRequestSchema,
    listNetworksRequestSchema,
    swarmNodeIdRequestSchema,
    listServicesRequestSchema,
    listTasksRequestSchema,
])
export type EngineBrokerRequest = z.output<typeof engineBrokerRequestSchema>
export type EngineBrokerRequestWire = z.input<typeof engineBrokerRequestSchema>

export type EngineBrokerInspectContainerRequest = Extract<
    EngineBrokerRequest,
    { verb: 'inspectContainer' }
>
export type EngineBrokerListContainersRequest = Extract<
    EngineBrokerRequest,
    { verb: 'listContainers' }
>
export type EngineBrokerLogsRequest = Extract<
    EngineBrokerRequest,
    { verb: 'logs' }
>
export type EngineBrokerExecRequest = Extract<
    EngineBrokerRequest,
    { verb: 'exec' }
>
export type EngineBrokerCreateContainerRequest = Extract<
    EngineBrokerRequest,
    { verb: 'createContainer' }
>
export type EngineBrokerStartContainerRequest = Extract<
    EngineBrokerRequest,
    { verb: 'startContainer' }
>
export type EngineBrokerRemoveContainerRequest = Extract<
    EngineBrokerRequest,
    { verb: 'removeContainer' }
>
export type EngineBrokerImageExistsRequest = Extract<
    EngineBrokerRequest,
    { verb: 'imageExists' }
>
export type EngineBrokerPullImageRequest = Extract<
    EngineBrokerRequest,
    { verb: 'pullImage' }
>
export type EngineBrokerNetworkExistsRequest = Extract<
    EngineBrokerRequest,
    { verb: 'networkExists' }
>
export type EngineBrokerListNetworksRequest = Extract<
    EngineBrokerRequest,
    { verb: 'listNetworks' }
>
export type EngineBrokerSwarmNodeIdRequest = Extract<
    EngineBrokerRequest,
    { verb: 'swarmNodeId' }
>
export type EngineBrokerListServicesRequest = Extract<
    EngineBrokerRequest,
    { verb: 'listServices' }
>
export type EngineBrokerListTasksRequest = Extract<
    EngineBrokerRequest,
    { verb: 'listTasks' }
>

export const engineBrokerContainerSummarySchema = z
    .object({
        id: z.string().min(1).max(256),
        running: z.boolean(),
        labels: labelsSchema,
        networks: z.array(z.string().min(1).max(256)).max(64),
        networkAddresses: z
            .record(
                z.string().min(1).max(256),
                z.array(z.string().min(1).max(64)).max(64)
            )
            .refine((value) => Object.keys(value).length <= 64, {
                message: 'At most 64 networks are allowed',
            }),
        publishedPorts: z.array(z.string().min(1).max(128)).max(128),
        health: z.enum(['healthy', 'unhealthy', 'starting', 'none']),
        healthcheckCommand: z.string().max(4096).nullable(),
        healthLog: z
            .object({
                start: z.string().max(128).nullable(),
                end: z.string().max(128).nullable(),
                exitCode: z
                    .number()
                    .int()
                    .min(-2_147_483_648)
                    .max(2_147_483_647)
                    .nullable(),
            })
            .strict()
            .nullable(),
    })
    .strict()
export type EngineBrokerContainerSummary = z.output<
    typeof engineBrokerContainerSummarySchema
>

export const engineBrokerContainerLogSummarySchema = z
    .object({
        id: z.string().min(1).max(256),
        names: z.array(z.string().min(1).max(256)).max(16),
        labels: labelsSchema,
        running: z.boolean(),
    })
    .strict()
export type EngineBrokerContainerLogSummary = z.output<
    typeof engineBrokerContainerLogSummarySchema
>

export const engineBrokerNetworkSummarySchema = z
    .object({
        id: z.string().min(1).max(256),
        name: z.string().max(256),
        driver: z.string().max(128),
        internal: z.boolean(),
        labels: labelsSchema,
        subnets: z.array(z.string().min(1).max(128)).max(64),
    })
    .strict()
export type EngineBrokerNetworkSummary = z.output<
    typeof engineBrokerNetworkSummarySchema
>

export const engineBrokerSwarmServiceSummarySchema = z
    .object({
        id: z.string().min(1).max(256),
        name: z.string().max(256),
        labels: labelsSchema,
        containerLabels: labelsSchema,
    })
    .strict()
export type EngineBrokerSwarmServiceSummary = z.output<
    typeof engineBrokerSwarmServiceSummarySchema
>

export const engineBrokerSwarmTaskSummarySchema = z
    .object({
        id: z.string().min(1).max(256),
        serviceId: z.string().max(256),
        nodeId: z.string().max(256).nullable(),
        desiredState: z.string().max(128).nullable(),
        state: z.string().max(128).nullable(),
        labels: labelsSchema,
        networkAddresses: z
            .record(
                z.string().min(1).max(256),
                z.array(z.string().min(1).max(64)).max(64)
            )
            .refine((value) => Object.keys(value).length <= 64, {
                message: 'At most 64 networks are allowed',
            }),
    })
    .strict()
export type EngineBrokerSwarmTaskSummary = z.output<
    typeof engineBrokerSwarmTaskSummarySchema
>

export const engineBrokerInspectContainerResultSchema = z
    .object({
        container: engineBrokerContainerSummarySchema.nullable(),
    })
    .strict()
export const engineBrokerListContainersResultSchema = z
    .object({
        containers: z.array(engineBrokerContainerLogSummarySchema).max(1_000),
    })
    .strict()
export const engineBrokerLogsResultSchema = z
    .object({
        output: z.string().max(65_536),
        bytes: z.number().int().min(0).max(65_536),
        truncated: z.boolean(),
    })
    .strict()
export const engineBrokerExecResultSchema = z
    .object({
        exitCode: z
            .number()
            .int()
            .min(-2_147_483_648)
            .max(2_147_483_647)
            .nullable(),
        output: z.string().max(16_384),
        timedOut: z.boolean(),
        truncated: z.boolean(),
    })
    .strict()
export const engineBrokerCreateContainerResultSchema = z
    .object({
        containerId: z.string().min(1).max(256),
    })
    .strict()
export const engineBrokerStartContainerResultSchema = z
    .object({ ok: z.literal(true) })
    .strict()
export const engineBrokerRemoveContainerResultSchema = z
    .object({ ok: z.literal(true) })
    .strict()
export const engineBrokerImageExistsResultSchema = z
    .object({ exists: z.boolean() })
    .strict()
export const engineBrokerPullImageResultSchema = z
    .object({ pulled: z.literal(true) })
    .strict()
export const engineBrokerNetworkExistsResultSchema = z
    .object({ exists: z.boolean() })
    .strict()
export const engineBrokerListNetworksResultSchema = z
    .object({
        networks: z.array(engineBrokerNetworkSummarySchema).max(256),
    })
    .strict()
export const engineBrokerSwarmNodeIdResultSchema = z
    .object({ nodeId: z.string().min(1).max(256).nullable() })
    .strict()
export const engineBrokerListServicesResultSchema = z
    .object({
        services: z.array(engineBrokerSwarmServiceSummarySchema).max(1_000),
    })
    .strict()
export const engineBrokerListTasksResultSchema = z
    .object({
        tasks: z.array(engineBrokerSwarmTaskSummarySchema).max(2_000),
    })
    .strict()

export const engineBrokerResultSchema = z.union([
    engineBrokerInspectContainerResultSchema,
    engineBrokerListContainersResultSchema,
    engineBrokerLogsResultSchema,
    engineBrokerExecResultSchema,
    engineBrokerCreateContainerResultSchema,
    engineBrokerStartContainerResultSchema,
    engineBrokerRemoveContainerResultSchema,
    engineBrokerImageExistsResultSchema,
    engineBrokerPullImageResultSchema,
    engineBrokerNetworkExistsResultSchema,
    engineBrokerListNetworksResultSchema,
    engineBrokerSwarmNodeIdResultSchema,
    engineBrokerListServicesResultSchema,
    engineBrokerListTasksResultSchema,
])

export type EngineBrokerInspectContainerResult = z.output<
    typeof engineBrokerInspectContainerResultSchema
>
export type EngineBrokerListContainersResult = z.output<
    typeof engineBrokerListContainersResultSchema
>
export type EngineBrokerLogsResult = z.output<
    typeof engineBrokerLogsResultSchema
>
export type EngineBrokerExecResult = z.output<
    typeof engineBrokerExecResultSchema
>
export type EngineBrokerCreateContainerResult = z.output<
    typeof engineBrokerCreateContainerResultSchema
>
export type EngineBrokerStartContainerResult = z.output<
    typeof engineBrokerStartContainerResultSchema
>
export type EngineBrokerRemoveContainerResult = z.output<
    typeof engineBrokerRemoveContainerResultSchema
>
export type EngineBrokerImageExistsResult = z.output<
    typeof engineBrokerImageExistsResultSchema
>
export type EngineBrokerPullImageResult = z.output<
    typeof engineBrokerPullImageResultSchema
>
export type EngineBrokerNetworkExistsResult = z.output<
    typeof engineBrokerNetworkExistsResultSchema
>
export type EngineBrokerListNetworksResult = z.output<
    typeof engineBrokerListNetworksResultSchema
>
export type EngineBrokerSwarmNodeIdResult = z.output<
    typeof engineBrokerSwarmNodeIdResultSchema
>
export type EngineBrokerListServicesResult = z.output<
    typeof engineBrokerListServicesResultSchema
>
export type EngineBrokerListTasksResult = z.output<
    typeof engineBrokerListTasksResultSchema
>

export const engineBrokerAuditRecordSchema = z
    .object({
        id: z.number().int().positive(),
        callerId: z.string().min(1).max(128),
        capability: z.string().min(1).max(128),
        verb: z.string().min(1).max(64),
        allowed: z.boolean(),
        reason: z.string().min(1).max(256),
        requestHash: z.string().regex(/^[0-9a-f]{64}$/),
        createdAt: z.number().int().nonnegative(),
    })
    .strict()
export type EngineBrokerAuditRecord = z.output<
    typeof engineBrokerAuditRecordSchema
>

export const engineBrokerSuccessResponseSchema = z
    .object({
        ok: z.literal(true),
        capability: engineBrokerCapabilitySchema,
        verb: engineBrokerVerbSchema,
        result: engineBrokerResultSchema,
    })
    .strict()
export type EngineBrokerSuccessResponse = z.output<
    typeof engineBrokerSuccessResponseSchema
>

export const engineBrokerRefusalSchema = z
    .object({
        ok: z.literal(false),
        code: engineBrokerRefusalCodeSchema,
        dependency: z.string().min(1).max(128),
        manualPath: z.string().min(1).max(512),
        message: z.string().min(1).max(512),
        retryable: z.boolean(),
    })
    .strict()
export type EngineBrokerRefusal = z.output<typeof engineBrokerRefusalSchema>

export const engineBrokerResponseSchema = z.discriminatedUnion('ok', [
    engineBrokerSuccessResponseSchema,
    engineBrokerRefusalSchema,
])
export type EngineBrokerResponse = z.output<typeof engineBrokerResponseSchema>

const executeOps = standard.zod(
    engineBrokerRequestSchema,
    'engineBrokerExecute'
)

/** Execute one allowlisted engine capability. Admin door only. */
export const nodeEngineBrokerExecuteContract = executeOps
    .create({ bodySchema: engineBrokerRequestSchema })
    .path('/engine-broker/execute')
    .summary('Execute one allowlisted engine capability')
    .input((b) => b.body(engineBrokerRequestSchema))
    .output(engineBrokerResponseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const nodeEngineBrokerContract = oc.router({
    execute: nodeEngineBrokerExecuteContract,
})
