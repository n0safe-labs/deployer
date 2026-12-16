import { eventIterator, oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

/** One consistent view of the deployment's runtime configuration. */
export const runtimeConfigSnapshotSchema = z.object({
    revision: z.string(),
    etag: z.string(),
    updatedAt: z.iso.datetime(),
    env: z.record(z.string(), z.string()),
    settings: z.record(z.string(), z.unknown()),
    redactedKeys: z.array(z.string()),
})

export type RuntimeConfigSnapshot = z.infer<typeof runtimeConfigSnapshotSchema>

export const runtimeConfigWatchQuerySchema = z.object({
    after: z.string().min(1).max(512).optional(),
})

export type RuntimeConfigWatchQuery = z.infer<
    typeof runtimeConfigWatchQuerySchema
>

/** One config change event pushed on `config.watch`. */
export const runtimeConfigWatchEventSchema = z.object({
    revision: z.string(),
    etag: z.string(),
    updatedAt: z.iso.datetime(),
    changedKeys: z.array(z.string()),
    env: z.record(z.string(), z.string()),
    settings: z.record(z.string(), z.unknown()),
    redactedKeys: z.array(z.string()),
})

export type RuntimeConfigWatchEvent = z.infer<
    typeof runtimeConfigWatchEventSchema
>

export const runtimeConfigGetContract = standard
    .zod(runtimeConfigSnapshotSchema, 'runtimeConfigSnapshot')
    .read()
    .path('/v1/config')
    .input(z.object({}))
    .output(runtimeConfigSnapshotSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeConfigWatchContract = standard
    .zod(runtimeConfigWatchEventSchema, 'runtimeConfigWatchEvent')
    .list()
    .path('/v1/config/watch')
    .input((b) => b.query(runtimeConfigWatchQuerySchema))
    .output(eventIterator(runtimeConfigWatchEventSchema))
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeConfigContract = oc.router({
    get: runtimeConfigGetContract,
    watch: runtimeConfigWatchContract,
})

export type RuntimeConfigContract = typeof runtimeConfigContract
