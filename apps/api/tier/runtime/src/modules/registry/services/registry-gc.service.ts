import { Context, Effect, Schedule } from 'effect'

import { Logger } from '@nestjs/common'

import type { EffectHostShape } from '@deployer/nest-effect'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    planRegistryBlobGc,
    type RegistryManifestDescriptor,
} from '../registry-gc/registry-gc.policy'
import {
    RegistryGcStore,
    type RegistryGcStoreRequirements,
} from '../repositories/registry-gc.store'

import {
    RegistryClient,
    type RegistryClientRequirements,
    type RegistryClientShape,
    type RegistryManifestDocument,
} from './registry-client.service'

/**
 * C07 — the registry half of image garbage collection.
 *
 * `image-garbage-collection.service.ts` removes engine tags and dangling
 * images. A registry keeps the blobs those tags addressed, so a registry sweep
 * is the only thing that actually frees that disk. The sweep is:
 *
 *   catalogue → tags → manifests → blobs
 *
 * and it deletes a blob only when no KEPT manifest references it. The planner
 * receives the references from the deployment ledger (container images,
 * artifacts, promotions, rollback targets), so an image a rollback can restore
 * is never collected.
 *
 * A run is DRY BY DEFAULT: the contract caller must pass `dryRun: false` to
 * delete, and the scheduled path uses the retention grace. That makes the first
 * run on an installation a report, not an irreversible action.
 */
export type RegistryGcReport = {
    readonly dryRun: boolean
    readonly scannedRepositories: number
    readonly scannedManifests: number
    readonly deletedTags: number
    readonly deletedManifests: number
    readonly deletedBlobs: number
    readonly reclaimedBytes: number
    readonly keptManifests: number
    readonly protectedManifests: number
    readonly graceManifests: number
    /** Why the run did nothing (registry not configured, no repositories, …). */
    readonly skippedReason: string | null
    readonly finishedAt: string
}

export type RegistryGcRunOptions = {
    readonly dryRun?: boolean
    /** Images younger than this are kept even when unreferenced. */
    readonly retentionDays?: number
}

export type RegistryGarbageCollectionShape = {
    readonly run: (
        options?: RegistryGcRunOptions
    ) => Effect.Effect<
        RegistryGcReport,
        RuntimeInvalid,
        | RegistryClient
        | RegistryGcStore
        | RegistryClientRequirements
        | RegistryGcStoreRequirements
    >
}

const DAY_MS = 24 * 60 * 60 * 1000
export const REGISTRY_GC_DEFAULT_RETENTION_DAYS = 7

function textOf(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function numberOrZero(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? Math.floor(value)
        : 0
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function digestOf(value: unknown): string | null {
    const record = recordOf(value)
    return record === null ? null : textOf(record.digest)
}

function manifestBlobs(
    document: RegistryManifestDocument
): { digest: string; sizeBytes: number }[] {
    const blobs: { digest: string; sizeBytes: number }[] = []
    const config = recordOf(document.body.config)
    const configDigest = config === null ? null : textOf(config.digest)
    if (configDigest !== null) {
        blobs.push({
            digest: configDigest,
            sizeBytes: config === null ? 0 : numberOrZero(config.size),
        })
    }
    const layers = document.body.layers
    if (Array.isArray(layers)) {
        for (const layer of layers) {
            const record = recordOf(layer)
            const digest = record === null ? null : textOf(record.digest)
            if (digest !== null) {
                blobs.push({
                    digest,
                    sizeBytes: record === null ? 0 : numberOrZero(record.size),
                })
            }
        }
    }
    return blobs
}

/** One entry per blob digest; a layer shared by two children is counted once. */
function dedupeBlobs(
    blobs: readonly { digest: string; sizeBytes: number }[]
): { digest: string; sizeBytes: number }[] {
    const byDigest = new Map<string, { digest: string; sizeBytes: number }>()
    for (const blob of blobs) {
        const existing = byDigest.get(blob.digest)
        if (existing === undefined || existing.sizeBytes === 0) {
            byDigest.set(blob.digest, blob)
        }
    }
    return [...byDigest.values()]
}

class RegistryGarbageCollectionImpl implements RegistryGarbageCollectionShape {
    run(
        options: RegistryGcRunOptions = {}
    ): ReturnType<RegistryGarbageCollectionShape['run']> {
        return Effect.gen(function* () {
            const client = yield* RegistryClient
            const store = yield* RegistryGcStore
            const dryRun = options.dryRun !== false
            const retentionDays =
                options.retentionDays ?? REGISTRY_GC_DEFAULT_RETENTION_DAYS
            const now = Date.now()
            const report = {
                dryRun,
                scannedRepositories: 0,
                scannedManifests: 0,
                deletedTags: 0,
                deletedManifests: 0,
                deletedBlobs: 0,
                reclaimedBytes: 0,
                keptManifests: 0,
                protectedManifests: 0,
                graceManifests: 0,
                skippedReason: null as string | null,
                finishedAt: new Date(now).toISOString(),
            }

            const repositories = yield* client.catalog()
            report.scannedRepositories = repositories.length
            if (repositories.length === 0) {
                report.skippedReason =
                    'The embedded registry has no repositories to collect.'
                return report
            }

            const references = yield* store.listProtectedReferences()
            const manifests: RegistryManifestDescriptor[] = []
            const seen = new Set<string>()

            for (const repository of repositories) {
                const tags = yield* client.tags(repository)
                for (const tag of tags) {
                    const document = yield* client.manifest(repository, tag)
                    if (document === null) continue
                    const key = `${repository}@${document.digest}`
                    if (seen.has(key)) {
                        const existing = manifests.find(
                            (entry) =>
                                entry.repository === repository &&
                                entry.digest === document.digest
                        )
                        if (existing !== undefined) {
                            manifests[manifests.indexOf(existing)] = {
                                ...existing,
                                tags: [...existing.tags, tag],
                            }
                        }
                        continue
                    }
                    seen.add(key)
                    manifests.push({
                        repository,
                        digest: document.digest,
                        tags: [tag],
                        createdAt: yield* manifestCreatedAt(
                            client,
                            repository,
                            document
                        ),
                        sizeBytes: numberOrZero(document.body.size),
                        blobs: manifestBlobs(document),
                    })
                }
            }

            // An index/list manifest is a pointer; fold each child manifest's
            // BLOBS into the parent so they are reference-counted with the tag
            // that names it. Keeping the children as separate, untagged
            // manifests would let the planner delete a layer a kept index needs.
            for (let index = 0; index < manifests.length; index += 1) {
                const manifest = manifests[index]
                if (manifest === undefined) continue
                const indexDocument = yield* client.manifest(
                    manifest.repository,
                    manifest.digest
                )
                const children = indexDocument?.body.manifests
                if (!Array.isArray(children)) continue
                const blobs = [...manifest.blobs]
                let createdAt = manifest.createdAt
                for (const child of children) {
                    const digest = digestOf(child)
                    if (digest === null) continue
                    const childDocument = yield* client.manifest(
                        manifest.repository,
                        digest
                    )
                    if (childDocument === null) continue
                    blobs.push(...manifestBlobs(childDocument))
                    createdAt ??= yield* manifestCreatedAt(
                        client,
                        manifest.repository,
                        childDocument
                    )
                }
                manifests[index] = {
                    ...manifest,
                    createdAt,
                    blobs: dedupeBlobs(blobs),
                }
            }

            report.scannedManifests = manifests.length
            const plan = planRegistryBlobGc({
                manifests,
                references,
                options: {
                    now,
                    retentionGraceMs: Math.max(0, retentionDays) * DAY_MS,
                },
            })
            report.keptManifests = plan.keptManifests
            report.protectedManifests = plan.protectedManifests
            report.graceManifests = plan.graceManifests
            report.reclaimedBytes = plan.reclaimedBytes
            report.deletedTags = plan.deleteTags.length

            if (dryRun) {
                report.skippedReason =
                    'Dry run: nothing was deleted. Run again with dryRun=false to collect the reported blobs.'
                return report
            }

            for (const reference of plan.deleteManifests) {
                const [repository, digest] = splitDigestReference(reference)
                if (repository === null || digest === null) continue
                yield* client.deleteManifest(repository, digest)
                report.deletedManifests += 1
            }
            for (const reference of plan.deleteBlobs) {
                const [repository, digest] = splitDigestReference(reference)
                if (repository === null || digest === null) continue
                yield* client.deleteBlob(repository, digest)
                report.deletedBlobs += 1
            }
            if (report.reclaimedBytes > 0) {
                yield* store.recordReclaimedBytes(report.reclaimedBytes)
            }
            report.finishedAt = new Date().toISOString()
            return report
        })
    }
}

function splitDigestReference(
    reference: string
): [repository: string | null, digest: string | null] {
    const at = reference.lastIndexOf('@')
    if (at <= 0) return [null, null]
    return [reference.slice(0, at), reference.slice(at + 1)]
}

function manifestCreatedAt(
    client: RegistryClientShape,
    repository: string,
    document: RegistryManifestDocument
): Effect.Effect<string | null, RuntimeInvalid, RegistryClientRequirements> {
    const annotation = recordOf(document.body.annotations)
    const annotated =
        annotation === null
            ? null
            : textOf(annotation['org.opencontainers.image.created'])
    if (annotated !== null) return Effect.succeed(annotated)
    const configDigest = digestOf(document.body.config)
    if (configDigest === null) return Effect.succeed(null)
    return client.blob(repository, configDigest).pipe(
        Effect.map((config) => {
            const created = config === null ? null : textOf(config.created)
            return created
        }),
        Effect.catch(() => Effect.succeed(null))
    )
}

export class RegistryGarbageCollection extends Context.Service<
    RegistryGarbageCollection,
    RegistryGarbageCollectionShape
>()('runtime/RegistryGarbageCollection') {
    static readonly live = RegistryGarbageCollectionImpl
}

export const REGISTRY_GARBAGE_COLLECTION = Symbol(
    'runtime:registry-garbage-collection'
)

export const REGISTRY_GC_INTERVAL_MS = 24 * 60 * 60 * 1000
const REGISTRY_GC_STARTUP_DELAY_MS = 15 * 60 * 1000

/**
 * Schedules the registry sweep. Real (not dry) runs are safe here because the
 * planner keeps anything referenced or younger than the grace; the operator
 * endpoint exists for an immediate, inspectable dry run.
 */
export function startRegistryGarbageCollection(
    host: EffectHostShape,
    intervalMs: number = REGISTRY_GC_INTERVAL_MS,
    initialDelayMs: number = REGISTRY_GC_STARTUP_DELAY_MS
) {
    const logger = new Logger('RegistryGarbageCollection')
    const stop = host.fork(
        'runtime/registry-garbage-collection',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const gc = yield* RegistryGarbageCollection
                        const report = yield* gc.run({
                            dryRun: false,
                            retentionDays: REGISTRY_GC_DEFAULT_RETENTION_DAYS,
                        })
                        yield* Effect.logInfo(
                            `Registry GC: ${String(report.deletedManifests)} manifest(s), ` +
                                `${String(report.deletedBlobs)} blob(s), ` +
                                `${String(report.reclaimedBytes)} byte(s) reclaimed`
                        )
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Registry GC run failed: ${String(error)}`
                                )
                            })
                        )
                    ),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )
    logger.log(
        `Registry garbage collection scheduled every ${String(intervalMs / 3_600_000)} hours`
    )
    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
