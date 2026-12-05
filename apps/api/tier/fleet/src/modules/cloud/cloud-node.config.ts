import z from 'zod/v4'

import { imagePinProblem } from '@deployer/env'
import type { CloudJoinGap } from '@deployer/fleet-contracts'

/**
 * The `CLOUD_NODE_*` environment block the cloud-init join path reads.
 *
 * These values belong to the FLEET, not to one server: they name where a new node joins the
 * swarm, which mesh seed it dials, and which node-agent image it runs. They are read where the
 * cloud-init is built, so an operator can see the exact variable a missing value names.
 */
export const cloudNodeEnvSchema = z.object({
    /** One or more public `host:2377` addresses of swarm managers, comma separated. */
    CLOUD_NODE_CONTROL_PLANE_ADDRESS: z.string().trim().optional(),
    /** A pinned node-agent image reference (a floating tag is refused). */
    CLOUD_NODE_AGENT_IMAGE: z.string().trim().optional(),
    /** One or more `ws://`/`wss://` mesh seed addresses, comma separated. */
    CLOUD_NODE_MESH_SEEDS: z.string().trim().optional(),
    /** The node-agent peer-door port; defaults to the catalog's 3106. */
    CLOUD_NODE_AGENT_PORT: z.coerce
        .number()
        .int()
        .min(1)
        .max(65_535)
        .optional(),
    /**
     * Override the address this node advertises to the mesh. Unset means cloud-init derives
     * `ws://<provider public IPv4>:<agent port>/mesh/ws` from the instance metadata service.
     */
    CLOUD_NODE_MESH_ADVERTISE_URL: z.url().optional(),
})

export type CloudNodeEnv = z.infer<typeof cloudNodeEnvSchema>

export type CloudNodeConfig = {
    readonly controlPlaneAddresses: readonly string[]
    readonly agentImage: string | null
    readonly meshSeeds: readonly string[]
    readonly agentPort: number
    readonly meshAdvertiseUrl: string | null
}

export type CloudNodeConfigResult = {
    readonly config: CloudNodeConfig
    readonly gaps: readonly CloudJoinGap[]
}

const DEFAULT_AGENT_PORT = 3106

/**
 * Split a comma-separated env value, trimming and dropping empty entries.
 *
 * A trailing comma is a typo, not an address; dropping it keeps the resulting command valid
 * without pretending an empty value was provided.
 */
function splitList(value: string | undefined): string[] {
    return (value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
}

/** Every value a node needs before a cloud-init can be emitted, and the gaps for the missing ones. */
export function readCloudNodeConfig(
    env: Record<string, string | undefined> = process.env
): CloudNodeConfigResult {
    const parsed = cloudNodeEnvSchema.parse(env)
    const gaps: CloudJoinGap[] = []

    const controlPlaneAddresses = splitList(
        parsed.CLOUD_NODE_CONTROL_PLANE_ADDRESS
    )
    if (controlPlaneAddresses.length === 0) {
        gaps.push({
            key: 'control-plane-address',
            env: 'CLOUD_NODE_CONTROL_PLANE_ADDRESS',
            message:
                'No public control-plane address is configured. Set CLOUD_NODE_CONTROL_PLANE_ADDRESS to the manager address a new node dials (host:2377).',
        })
    } else {
        const malformed = controlPlaneAddresses.filter(
            (address) => !/^[^:\s]+:\d{1,5}$/.test(address)
        )
        if (malformed.length > 0) {
            gaps.push({
                key: 'control-plane-address',
                env: 'CLOUD_NODE_CONTROL_PLANE_ADDRESS',
                message: `The control-plane address must be host:port: ${malformed.join(', ')}`,
            })
        }
    }

    const agentImage = parsed.CLOUD_NODE_AGENT_IMAGE ?? null
    if (agentImage === null || agentImage.length === 0) {
        gaps.push({
            key: 'agent-image',
            env: 'CLOUD_NODE_AGENT_IMAGE',
            message:
                'No node-agent image is configured. Set CLOUD_NODE_AGENT_IMAGE to the pinned image a provisioned node runs.',
        })
    } else {
        const problem = imagePinProblem(agentImage, {
            allowFloating: false,
            production: true,
            requireVersion: false,
        })
        if (problem !== null) {
            gaps.push({
                key: 'agent-image',
                env: 'CLOUD_NODE_AGENT_IMAGE',
                message: problem.reason,
            })
        }
    }

    const meshSeeds = splitList(parsed.CLOUD_NODE_MESH_SEEDS)
    if (meshSeeds.length === 0) {
        gaps.push({
            key: 'mesh-seeds',
            env: 'CLOUD_NODE_MESH_SEEDS',
            message:
                'No mesh seed is configured. Set CLOUD_NODE_MESH_SEEDS to the ws:// address a provisioned node dials to join the mesh.',
        })
    } else {
        const malformed = meshSeeds.filter((seed) => {
            try {
                const url = new URL(seed)
                return url.protocol !== 'ws:' && url.protocol !== 'wss:'
            } catch {
                return true
            }
        })
        if (malformed.length > 0) {
            gaps.push({
                key: 'mesh-seeds',
                env: 'CLOUD_NODE_MESH_SEEDS',
                message: `The mesh seed must be a ws:// or wss:// URL: ${malformed.join(', ')}`,
            })
        }
    }

    const advertise = parsed.CLOUD_NODE_MESH_ADVERTISE_URL
    if (advertise !== undefined) {
        try {
            const url = new URL(advertise)
            if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
                gaps.push({
                    key: 'mesh-advertise-url',
                    env: 'CLOUD_NODE_MESH_ADVERTISE_URL',
                    message:
                        'The advertised mesh URL must be a ws:// or wss:// URL.',
                })
            }
        } catch {
            gaps.push({
                key: 'mesh-advertise-url',
                env: 'CLOUD_NODE_MESH_ADVERTISE_URL',
                message:
                    'The advertised mesh URL must be a ws:// or wss:// URL.',
            })
        }
    }

    return {
        config: {
            controlPlaneAddresses,
            agentImage,
            meshSeeds,
            agentPort: parsed.CLOUD_NODE_AGENT_PORT ?? DEFAULT_AGENT_PORT,
            meshAdvertiseUrl: parsed.CLOUD_NODE_MESH_ADVERTISE_URL ?? null,
        },
        gaps,
    }
}
