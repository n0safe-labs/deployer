/**
 * @fileoverview Zod schemas for raw dockerode network API responses.
 */

import z from 'zod/v4'

// ─── Network summary (docker.listNetworks) ────────────────────────────────────

// The Docker engine serialises an empty map or list as `null`, not as an absent key
// (`IPAM.Options`, `IPAM.Config`, `Labels`, `Containers` all do), so every collection here
// accepts `null` and normalises it to the empty value. Callers keep the same output types.
const stringRecord = z.record(z.string(), z.string())

export const dockerodeNetworkIpamConfigSchema = z
    .object({
        Subnet: z.string().optional(),
        Gateway: z.string().optional(),
        IPRange: z.string().optional(),
        AuxAddress: stringRecord.nullish().transform((v) => v ?? undefined),
    })
    .passthrough()

export const dockerodeNetworkIpamSchema = z
    .object({
        Driver: z.string().optional(),
        Options: stringRecord.nullish().transform((v) => v ?? undefined),
        Config: z
            .array(dockerodeNetworkIpamConfigSchema)
            .nullish()
            .transform((v) => v ?? []),
    })
    .passthrough()

export const dockerodeNetworkContainerAttachmentSchema = z
    .object({
        EndpointID: z.string().optional(),
        MacAddress: z.string().optional(),
        IPv4Address: z.string().optional(),
        IPv6Address: z.string().optional(),
    })
    .passthrough()

export const dockerodeNetworkSummarySchema = z
    .object({
        Id: z.string(),
        Name: z.string(),
        Driver: z.string().optional(),
        Scope: z.string().optional(),
        Internal: z.boolean().optional(),
        Attachable: z.boolean().optional(),
        IPAM: dockerodeNetworkIpamSchema.optional(),
        Containers: z
            .record(z.string(), dockerodeNetworkContainerAttachmentSchema)
            .nullish()
            .transform((v) => v ?? {}),
        Labels: stringRecord.nullish().transform((v) => v ?? {}),
        Created: z.string().optional(),
        EnableIPv6: z.boolean().optional(),
        Options: stringRecord.nullish().transform((v) => v ?? undefined),
    })
    .passthrough()

export type DockerodeNetworkSummary = z.infer<
    typeof dockerodeNetworkSummarySchema
>

// ─── Network inspect (docker.getNetwork(id).inspect) ──────────────────────────
// Not currently used — the codebase uses listNetworks only
