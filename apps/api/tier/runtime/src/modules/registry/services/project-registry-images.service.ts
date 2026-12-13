import { Context, Effect, Result } from 'effect'

import type {
    ProjectRegistryGcBody,
    ProjectRegistryGcResult,
    ProjectRegistryImage,
    ProjectRegistryImageListQuery,
    ProjectVulnerabilitySummary,
} from '@deployer/runtime-contracts'

import { RuntimeNotFound } from '../../../core/runtime.errors'
import {
    ProjectRegistryCredentials,
    type ResolvedProjectRegistryCredential,
} from '../project-registry-credentials/project-registry-credentials'
import {
    canonicalRepository,
    parseRepositoryIdentity,
    planProjectRegistryGc,
    repositoryOfImage,
    scanIdentifiersForDigest,
    summarizeStoredScan,
    tagOfImage,
    unavailableVulnerabilities,
    type ProjectRegistryTagDescriptor,
} from '../project-registry-images/project-registry-images.policy'
import { ProjectRegistryImageLedger } from '../repositories/project-registry-image-ledger.store'
import { ProjectRegistryScanStore } from '../repositories/project-registry-scan.store'

import {
    ProjectRegistryOciClient,
    type ProjectRegistryOciTarget,
} from './project-registry-oci.client'

/** A screen page needs a bounded number of registry calls, not one per tag forever. */
const MAX_REPOSITORIES = 25
const MAX_TAG_MANIFESTS = 200
const MANIFEST_CONCURRENCY = 6

function reasonOf(error: unknown): string {
    if (
        typeof error === 'object' &&
        error !== null &&
        'reason' in error &&
        typeof (error as { reason?: unknown }).reason === 'string'
    ) {
        return (error as { reason: string }).reason
    }
    return error instanceof Error ? error.message : String(error)
}

function cursorKey(image: ProjectRegistryImage): string {
    return `${image.repository}|${image.tag ?? image.digest ?? ''}`
}

function timeOf(value: string | null): number {
    if (value === null) return 0
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? 0 : parsed
}

function byUpdatedDesc(
    left: ProjectRegistryImage,
    right: ProjectRegistryImage
): number {
    const leftTime = timeOf(left.updatedAt)
    const rightTime = timeOf(right.updatedAt)
    if (leftTime !== rightTime) return rightTime - leftTime
    return left.reference.localeCompare(right.reference)
}

function targetOf(
    repository: string,
    resolved: ResolvedProjectRegistryCredential | null
): ProjectRegistryOciTarget {
    const identity = parseRepositoryIdentity(repository)
    return {
        host: identity.host,
        repository: identity.path,
        credential: resolved?.credential ?? null,
    }
}

function imageRow(input: {
    readonly repository: string
    readonly tag: string | null
    readonly digest: string | null
    readonly reference: string
    readonly sizeBytes: number | null
    readonly updatedAt: string | null
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly resolved: boolean
}): ProjectRegistryImage {
    return { ...input }
}

/** One ledger row rendered without a registry answer: honest, `resolved: false`. */
function ledgerImage(
    repository: string,
    row: {
        readonly image: string
        readonly digest: string
        readonly deploymentId: string | null
        readonly serviceId: string | null
        readonly createdAt: Date
    }
): ProjectRegistryImage {
    return imageRow({
        reference: row.image,
        repository,
        tag: tagOfImage(row.image),
        digest: row.digest,
        sizeBytes: null,
        updatedAt: row.createdAt.toISOString(),
        deploymentId: row.deploymentId,
        serviceId: row.serviceId,
        resolved: false,
    })
}

/**
 * C05 / FEAT-041 — the project's real registry listing, inspection and retention.
 *
 * ── WHAT THE LEDGER DECIDES AND WHAT THE REGISTRY DECIDES ─────────────────
 * The build ledger (`docker_image_sboms` joined to the project's services)
 * decides WHICH repositories belong to the project. The registry decides which
 * tags exist, their digests, sizes and creation times. Failure to ask the
 * registry is `registryError` plus the ledger's own rows marked `resolved:
 * false` — never an empty success.
 *
 * ── WHY MUTATIONS ARE HONEST RESULTS ──────────────────────────────────────
 * Docker Hub (and every registry that keeps its storage read-only) refuses
 * manifest deletion with `405`. That is the normal answer, so `deleteRegistryTag`
 * and `registryGc` report `deleted: false` / `refused` with the status instead of
 * pretending the bytes are gone. `reclaimedBytes` stays `null`: the OCI DELETE
 * endpoint does not report reclaimed storage, and summing manifest sizes would
 * claim space that the registry may not have freed.
 */
export type ProjectRegistryImagesShape = ProjectRegistryImagesImpl

class ProjectRegistryImagesImpl {
    /** The project's repositories from the build ledger, newest row first. */
    private ledgerByRepository(projectId: string) {
        return Effect.gen(function* () {
            const ledger = yield* ProjectRegistryImageLedger
            const rows = yield* ledger.listProjectImages(projectId)
            const byRepository = new Map<
                string,
                {
                    image: string
                    digest: string
                    deploymentId: string | null
                    serviceId: string | null
                    createdAt: Date
                }[]
            >()
            for (const row of rows) {
                const repository = repositoryOfImage(row.image)
                if (repository === null) continue
                const bucket = byRepository.get(repository) ?? []
                bucket.push(row)
                byRepository.set(repository, bucket)
            }
            return byRepository
        })
    }

    private repositoryForProject(projectId: string, repository: string) {
        return Effect.gen({ self: this }, function* () {
            const canonical = canonicalRepository(repository)
            const byRepository = yield* this.ledgerByRepository(projectId)
            if (!byRepository.has(canonical)) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `This project has not built an image in '${canonical}'.`,
                    })
                )
            }
            return canonical
        })
    }

    private resolveTarget(projectId: string, repository: string) {
        return Effect.gen(function* () {
            const credentials = yield* ProjectRegistryCredentials
            const resolved = yield* credentials.resolveForProjectImage(
                projectId,
                repository
            )
            return {
                resolved,
                target: targetOf(repository, resolved),
            }
        })
    }

    /** Record a successful registry call against a project credential. */
    private useResolved(resolved: ResolvedProjectRegistryCredential | null) {
        const id = resolved?.projectCredentialId ?? null
        if (id === null) return Effect.void
        return Effect.gen(function* () {
            const credentials = yield* ProjectRegistryCredentials
            yield* credentials.markUsed(id)
        })
    }

    list(projectId: string, query: ProjectRegistryImageListQuery) {
        return Effect.gen({ self: this }, function* () {
            const oci = yield* ProjectRegistryOciClient
            const byRepository = yield* this.ledgerByRepository(projectId)
            const requested =
                query.repository === undefined
                    ? null
                    : canonicalRepository(query.repository)
            const repositories =
                requested === null
                    ? [...byRepository.keys()]
                          .sort((left, right) => left.localeCompare(right))
                          .slice(0, MAX_REPOSITORIES)
                    : byRepository.has(requested)
                      ? [requested]
                      : []

            const rows: ProjectRegistryImage[] = []
            const errors: string[] = []

            for (const repository of repositories) {
                const ledgerRows = byRepository.get(repository) ?? []
                const { resolved, target } = yield* this.resolveTarget(
                    projectId,
                    repository
                )
                const tagResult = yield* oci.tags(target).pipe(Effect.result)
                if (Result.isFailure(tagResult)) {
                    errors.push(reasonOf(tagResult.failure))
                    rows.push(
                        ...ledgerRows.map((row) => ledgerImage(repository, row))
                    )
                    continue
                }
                yield* this.useResolved(resolved)
                const tags = [...tagResult.success].slice(0, MAX_TAG_MANIFESTS)
                const manifests = yield* Effect.all(
                    tags.map((tag) =>
                        oci.manifest(target, tag).pipe(Effect.result)
                    ),
                    { concurrency: MANIFEST_CONCURRENCY }
                )
                const ledgerByDigest = new Map(
                    ledgerRows.map((row) => [row.digest, row])
                )
                const matchedDigests = new Set<string>()
                tags.forEach((tag, index) => {
                    const manifest = manifests[index]
                    if (manifest === undefined || Result.isFailure(manifest)) {
                        if (manifest !== undefined) {
                            errors.push(reasonOf(manifest.failure))
                        }
                        rows.push(
                            imageRow({
                                reference: `${repository}:${tag}`,
                                repository,
                                tag,
                                digest: null,
                                sizeBytes: null,
                                updatedAt: null,
                                deploymentId: null,
                                serviceId: null,
                                resolved: false,
                            })
                        )
                        return
                    }
                    const document = manifest.success
                    if (document === null) {
                        rows.push(
                            imageRow({
                                reference: `${repository}:${tag}`,
                                repository,
                                tag,
                                digest: null,
                                sizeBytes: null,
                                updatedAt: null,
                                deploymentId: null,
                                serviceId: null,
                                resolved: false,
                            })
                        )
                        return
                    }
                    matchedDigests.add(document.digest)
                    const matched = ledgerByDigest.get(document.digest)
                    rows.push(
                        imageRow({
                            reference: `${repository}:${tag}`,
                            repository,
                            tag,
                            digest: document.digest,
                            sizeBytes: document.sizeBytes,
                            updatedAt: document.createdAt,
                            deploymentId: matched?.deploymentId ?? null,
                            serviceId: matched?.serviceId ?? null,
                            resolved: true,
                        })
                    )
                })

                // A ledger digest the registry no longer lists (GC untagged it) is
                // still a real historical image: show it as unresolved rather than
                // hiding the build. A tag the registry DID list is already above.
                const listedTags = new Set(tags)
                for (const row of ledgerRows) {
                    if (matchedDigests.has(row.digest)) continue
                    const tag = tagOfImage(row.image)
                    if (tag !== null && listedTags.has(tag)) continue
                    rows.push(ledgerImage(repository, row))
                }
            }

            const ordered = rows.sort(byUpdatedDesc)
            const start =
                query.cursor === undefined
                    ? 0
                    : Math.max(
                          0,
                          ordered.findIndex(
                              (row) => cursorKey(row) === query.cursor
                          ) + 1
                      )
            const page = ordered.slice(start, start + query.limit)
            const hasMore = ordered.length > start + query.limit
            const last = page[page.length - 1]
            return {
                images: page,
                repositories,
                nextCursor:
                    hasMore && last !== undefined ? cursorKey(last) : null,
                hasMore,
                registryError:
                    errors.length === 0 ? null : [...new Set(errors)].join(' '),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    inspect(
        projectId: string,
        input: { readonly repository: string; readonly reference: string }
    ) {
        return Effect.gen({ self: this }, function* () {
            const oci = yield* ProjectRegistryOciClient
            const scans = yield* ProjectRegistryScanStore
            const repository = yield* this.repositoryForProject(
                projectId,
                input.repository
            )
            const ledgerRows =
                (yield* this.ledgerByRepository(projectId)).get(repository) ??
                []
            const { resolved, target } = yield* this.resolveTarget(
                projectId,
                repository
            )
            const [tagResult, manifestResult] = yield* Effect.all(
                [
                    oci.tags(target).pipe(Effect.result),
                    oci.manifest(target, input.reference).pipe(Effect.result),
                ] as const,
                { concurrency: 2 }
            )

            const errors: string[] = []
            if (Result.isFailure(tagResult))
                errors.push(reasonOf(tagResult.failure))
            const manifest = Result.isSuccess(manifestResult)
                ? manifestResult.success
                : null
            if (Result.isFailure(manifestResult)) {
                errors.push(reasonOf(manifestResult.failure))
            }
            if (manifest === null && Result.isSuccess(manifestResult)) {
                errors.push(
                    `The registry has no reference '${input.reference}' in '${repository}'.`
                )
            }
            if (manifest !== null) {
                yield* this.useResolved(resolved)
            }

            const tags: {
                name: string
                digest: string | null
                sizeBytes: number | null
                updatedAt: string | null
            }[] = []
            if (Result.isSuccess(tagResult)) {
                const names = [...tagResult.success].slice(0, MAX_TAG_MANIFESTS)
                const documents = yield* Effect.all(
                    names.map((tag) =>
                        oci.manifest(target, tag).pipe(Effect.result)
                    ),
                    { concurrency: MANIFEST_CONCURRENCY }
                )
                names.forEach((tag, index) => {
                    const document = documents[index]
                    const value =
                        document === undefined || Result.isFailure(document)
                            ? null
                            : document.success
                    tags.push({
                        name: tag,
                        digest: value?.digest ?? null,
                        sizeBytes: value?.sizeBytes ?? null,
                        updatedAt: value?.createdAt ?? null,
                    })
                })
            }

            const isDigestReference = /^sha256:[a-f0-9]+$/i.test(
                input.reference
            )
            const reference = isDigestReference
                ? `${repository}@${input.reference}`
                : `${repository}:${input.reference}`
            const digest =
                manifest?.digest ??
                (isDigestReference ? input.reference : null) ??
                ledgerRows.find(
                    (row) =>
                        tagOfImage(row.image) === input.reference ||
                        row.image.endsWith(`:${input.reference}`)
                )?.digest ??
                null
            const ledgerMatch = ledgerRows.find(
                (row) => digest !== null && row.digest === digest
            )
            const image = imageRow({
                reference,
                repository,
                tag: isDigestReference ? null : input.reference,
                digest,
                sizeBytes: manifest?.sizeBytes ?? null,
                updatedAt: manifest?.createdAt ?? null,
                deploymentId: ledgerMatch?.deploymentId ?? null,
                serviceId: ledgerMatch?.serviceId ?? null,
                resolved: manifest !== null,
            })

            let vulnerabilities: ProjectVulnerabilitySummary
            if (digest === null) {
                vulnerabilities = unavailableVulnerabilities(
                    'The registry did not return a digest for this reference, so no stored scan can be matched.',
                    reference
                )
            } else {
                const stored = yield* scans.latestFor(
                    scanIdentifiersForDigest(repository, digest)
                )
                vulnerabilities =
                    stored === null
                        ? unavailableVulnerabilities(
                              'No stored scan exists for this digest. Scan it with the command below and the panel will show the verdict.',
                              reference
                          )
                        : summarizeStoredScan(stored, 100, reference)
            }

            return {
                image,
                tags,
                manifestDigest: manifest?.digest ?? null,
                mediaType: manifest?.mediaType ?? null,
                vulnerabilities,
                // The build-attempt ledger belongs to the builds module. The BFF
                // joins it by digest; this runtime answer never invents an attempt.
                artifact: null,
                registryError:
                    errors.length === 0 ? null : [...new Set(errors)].join(' '),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    deleteTag(
        projectId: string,
        input: { readonly repository: string; readonly tag: string }
    ) {
        return Effect.gen({ self: this }, function* () {
            const oci = yield* ProjectRegistryOciClient
            const repository = yield* this.repositoryForProject(
                projectId,
                input.repository
            )
            const { resolved, target } = yield* this.resolveTarget(
                projectId,
                repository
            )
            const manifestResult = yield* oci
                .manifest(target, input.tag)
                .pipe(Effect.result)
            if (Result.isFailure(manifestResult)) {
                return {
                    repository,
                    tag: input.tag,
                    deleted: false,
                    reason: reasonOf(manifestResult.failure),
                }
            }
            if (manifestResult.success === null) {
                return {
                    repository,
                    tag: input.tag,
                    deleted: false,
                    reason: `The registry has no tag '${input.tag}' in '${repository}'.`,
                }
            }
            const outcome = yield* oci.deleteManifest(
                target,
                manifestResult.success.digest
            )
            if (outcome.deleted) {
                yield* this.useResolved(resolved)
            }
            return {
                repository,
                tag: input.tag,
                deleted: outcome.deleted,
                reason: outcome.reason,
            }
        })
    }

    gc(projectId: string, body: ProjectRegistryGcBody) {
        return Effect.gen({ self: this }, function* () {
            const oci = yield* ProjectRegistryOciClient
            const byRepository = yield* this.ledgerByRepository(projectId)
            const repositories = [...byRepository.keys()]
                .sort((left, right) => left.localeCompare(right))
                .slice(0, MAX_REPOSITORIES)
            const dryRun = body.dryRun ?? true
            const keepLast = body.keepLast ?? 5
            const olderThanDays = body.olderThanDays ?? null
            const now = Date.now()
            const candidates: ProjectRegistryGcResult['candidates'] = []
            const refused: ProjectRegistryGcResult['refused'] = []
            const errors: string[] = []

            for (const repository of repositories) {
                const { resolved, target } = yield* this.resolveTarget(
                    projectId,
                    repository
                )
                const tagResult = yield* oci.tags(target).pipe(Effect.result)
                if (Result.isFailure(tagResult)) {
                    errors.push(reasonOf(tagResult.failure))
                    continue
                }
                yield* this.useResolved(resolved)
                const names = [...tagResult.success].slice(0, MAX_TAG_MANIFESTS)
                const documents = yield* Effect.all(
                    names.map((tag) =>
                        oci.manifest(target, tag).pipe(Effect.result)
                    ),
                    { concurrency: MANIFEST_CONCURRENCY }
                )
                const descriptors: ProjectRegistryTagDescriptor[] = []
                names.forEach((tag, index) => {
                    const document = documents[index]
                    if (document === undefined) return
                    if (Result.isFailure(document)) {
                        errors.push(reasonOf(document.failure))
                        descriptors.push({
                            tag,
                            digest: null,
                            createdAt: null,
                        })
                        return
                    }
                    descriptors.push({
                        tag,
                        digest: document.success?.digest ?? null,
                        createdAt: document.success?.createdAt ?? null,
                    })
                })
                const plan = planProjectRegistryGc({
                    repository,
                    tags: descriptors,
                    keepLast,
                    olderThanDays,
                    now,
                })
                candidates.push(...plan.candidates)
                refused.push(...plan.refused)
            }

            const completedAt = new Date().toISOString()
            // A listing failure anywhere makes the whole plan untrustworthy: no
            // deletion runs, and the answer says why.
            if (errors.length > 0) {
                return {
                    dryRun,
                    candidates,
                    deleted: [],
                    refused,
                    reclaimedBytes: null,
                    registryError: [...new Set(errors)].join(' '),
                    completedAt,
                }
            }
            if (dryRun) {
                return {
                    dryRun: true,
                    candidates,
                    deleted: [],
                    refused,
                    reclaimedBytes: null,
                    registryError: null,
                    completedAt,
                }
            }

            const deleted: ProjectRegistryGcResult['deleted'] = []
            for (const candidate of candidates) {
                if (candidate.digest === null) {
                    refused.push({
                        repository: candidate.repository,
                        tag: candidate.tag,
                        reason: 'The registry did not return this tag’s manifest digest.',
                    })
                    continue
                }
                const repository = candidate.repository
                const { resolved, target } = yield* this.resolveTarget(
                    projectId,
                    repository
                )
                const outcome = yield* oci.deleteManifest(
                    target,
                    candidate.digest
                )
                if (!outcome.deleted) {
                    refused.push({
                        repository,
                        tag: candidate.tag,
                        reason:
                            outcome.reason ??
                            'The registry refused the manifest delete.',
                    })
                    continue
                }
                yield* this.useResolved(resolved)
                deleted.push({ repository, tag: candidate.tag })
            }

            return {
                dryRun: false,
                candidates,
                deleted,
                refused,
                reclaimedBytes: null,
                registryError: null,
                completedAt,
            }
        })
    }

    vulnerabilities(
        projectId: string,
        input: {
            readonly repository: string
            readonly digest: string
            readonly limit: number
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const scans = yield* ProjectRegistryScanStore
            const repository = yield* this.repositoryForProject(
                projectId,
                input.repository
            )
            const identity = parseRepositoryIdentity(repository)
            const reference = `${identity.host}/${identity.path}@${
                input.digest.startsWith('sha256:')
                    ? input.digest
                    : `sha256:${input.digest}`
            }`
            const stored = yield* scans.latestFor(
                scanIdentifiersForDigest(repository, input.digest)
            )
            return stored === null
                ? unavailableVulnerabilities(
                      'No stored scan exists for this digest. Scan it with the command below and the panel will show the verdict.',
                      reference
                  )
                : summarizeStoredScan(stored, input.limit, reference)
        })
    }
}

export class ProjectRegistryImages extends Context.Service<
    ProjectRegistryImages,
    ProjectRegistryImagesShape
>()('runtime/ProjectRegistryImages') {
    static readonly live = ProjectRegistryImagesImpl
}
