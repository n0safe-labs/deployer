import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Docker network lifecycle: create (bridge/overlay with optional IPAM/options), remove, connect a
 * container and disconnect it. Built-in networks are refused by the service, never by hiding the
 * procedure.
 */

export const dockerNetworkDriverSchema = z.enum(['bridge', 'overlay'])
export type DockerNetworkDriver = z.output<typeof dockerNetworkDriverSchema>

export const dockerNetworkCreateBodySchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Name is required')
        .max(128)
        .regex(
            /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u,
            'Use letters, digits, dot, dash or underscore, starting with a letter or digit'
        ),
    driver: dockerNetworkDriverSchema.default('bridge'),
    subnet: z.string().trim().min(1).optional(),
    gateway: z.string().trim().min(1).optional(),
    ipam: z
        .object({
            subnet: z.string().trim().min(1).optional(),
            gateway: z.string().trim().min(1).optional(),
        })
        .optional(),
    internal: z.boolean().optional(),
    attachable: z.boolean().optional(),
    options: z.record(z.string(), z.string()).optional(),
})
export type DockerNetworkCreateBodyInput = z.output<
    typeof dockerNetworkCreateBodySchema
>

export const dockerNetworkRemoveBodySchema = z.object({
    networkIdOrName: z.string().trim().min(1),
})
export type DockerNetworkRemoveBodyInput = z.output<
    typeof dockerNetworkRemoveBodySchema
>

export const dockerNetworkConnectBodySchema = z.object({
    networkIdOrName: z.string().trim().min(1),
    containerId: z.string().trim().min(1),
    aliases: z.array(z.string().trim().min(1)).optional(),
})
export type DockerNetworkConnectBodyInput = z.output<
    typeof dockerNetworkConnectBodySchema
>

export const dockerNetworkDisconnectBodySchema = z.object({
    networkIdOrName: z.string().trim().min(1),
    containerId: z.string().trim().min(1),
    force: z.boolean().optional(),
})
export type DockerNetworkDisconnectBodyInput = z.output<
    typeof dockerNetworkDisconnectBodySchema
>

export const dockerNetworkCreatedSchema = z.object({
    id: z.string(),
    name: z.string(),
    driver: z.string(),
})
export type DockerNetworkCreated = z.output<typeof dockerNetworkCreatedSchema>

export const dockerNetworkMutationAckSchema = z.object({
    ok: z.literal(true),
})
export type DockerNetworkMutationAck = z.output<
    typeof dockerNetworkMutationAckSchema
>

const createdOps = standard.zod(
    dockerNetworkCreatedSchema,
    'dockerNetworkCreated'
)
const ackOps = standard.zod(
    dockerNetworkMutationAckSchema,
    'dockerNetworkMutationAck'
)

export const dockerCreateNetworkContract = createdOps
    .create()
    .path('/')
    .input((b) => b.body(dockerNetworkCreateBodySchema))
    .output((b) => b.body(dockerNetworkCreatedSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerRemoveNetworkContract = ackOps
    .create()
    .path('/remove')
    .input((b) => b.body(dockerNetworkRemoveBodySchema))
    .output((b) => b.body(dockerNetworkMutationAckSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerConnectNetworkContract = ackOps
    .create()
    .path('/connect')
    .input((b) => b.body(dockerNetworkConnectBodySchema))
    .output((b) => b.body(dockerNetworkMutationAckSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerDisconnectNetworkContract = ackOps
    .create()
    .path('/disconnect')
    .input((b) => b.body(dockerNetworkDisconnectBodySchema))
    .output((b) => b.body(dockerNetworkMutationAckSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
