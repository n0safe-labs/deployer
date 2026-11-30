/**
 * @fileoverview Zod schemas for raw dockerode volume API responses.
 */

import z from 'zod/v4'

const stringRecord = z.record(z.string(), z.string())

// ─── Volume entry (docker.listVolumes → Volumes[]) ────────────────────────────

export const dockerodeVolumeEntrySchema = z
    .object({
        /** Volume name */
        Name: z.string(),
        /** Volume driver */
        Driver: z.string().optional(),
        /** Mountpoint path on host */
        Mountpoint: z.string().optional(),
        /** Created timestamp */
        CreatedAt: z.string().optional(),
        /** Volume status (driver-specific) */
        Status: stringRecord.nullish().transform((v) => v ?? undefined),
        /** Labels. Docker 29 sends NULL for a volume without labels; a strict record dropped the whole list. */
        Labels: stringRecord.nullish().transform((v) => v ?? {}),
        /** Scope (local, global) */
        Scope: z.string().optional(),
        /** Options (driver-specific) */
        Options: stringRecord.nullish().transform((v) => v ?? undefined),
        /** Usage data */
        UsageData: z
            .object({
                Size: z.number().optional(),
                RefCount: z.number().optional(),
            })
            .passthrough()
            .optional(),
    })
    .passthrough()

export type DockerodeVolumeEntry = z.infer<typeof dockerodeVolumeEntrySchema>

// ─── Volume list response (docker.listVolumes) ────────────────────────────────

export const dockerodeVolumeListResponseSchema = z
    .object({
        Volumes: z.array(dockerodeVolumeEntrySchema).default([]),
        // Docker 29 answers `Warnings: null` when there are none.
        Warnings: z
            .array(z.string())
            .nullish()
            .transform((v) => v ?? undefined),
    })
    .passthrough()

export type DockerodeVolumeListResponse = z.infer<
    typeof dockerodeVolumeListResponseSchema
>
