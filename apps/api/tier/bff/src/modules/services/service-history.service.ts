import { ORPCError } from '@orpc/client'
import { Context, Effect } from 'effect'

import type {
    ServiceRuntimeDrift,
    ServiceRuntimeDriftKey,
    ServiceRuntimeDriftItem,
} from '@deployer/bff-contracts'
import {
    deployerManifestSchema,
    type DeployerManifest,
} from '@deployer/project-contracts'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'

import { ProjectServiceNotFoundError } from '../projects/projects.errors'
import { isoOrNull } from '../projects/projects.mappers'
import { attempt, newOutcomes } from '../settings/read-outcome'
import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'
import {
    ServiceManifestInvalidError,
    ServiceManifestStaleError,
    ServiceRevisionMissingError,
} from './services.errors'

/** A plain object, as `providerConfig` is stored on the service row. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The KEYS of the sealed release manifest's environment map, or null when
 * the deployment in force carries no sealed manifest to compare against.
 * Only keys are read: entries are `{ ref, hash }` and neither is emitted.
 */
function sealedEnvironmentKeys(manifest: unknown): Set<string> | null {
    if (!isRecord(manifest)) return null
    const variables = manifest.environmentVariables
    if (!isRecord(variables)) return null
    return new Set(Object.keys(variables))
}

/** Every saved key unknown, with the one reason that applies. */
function unknownKeys(
    keys: readonly string[],
    reason: string
): ServiceRuntimeDriftKey[] {
    return [...new Set(keys)]
        .sort()
        .map((key) => ({ key, state: 'unknown' as const, reason }))
}

/** The effective-config path the configured container image lives at. */
const IMAGE_CONFIG_PATH = 'source.customData.containerImage'

/** `undefined` has no JSON form; every other config value is shown as the file wrote it. */
function text(value: unknown): string {
    if (value === undefined) return ''
    if (value === null) return 'null'
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return '[unserializable value]'
    }
    try {
        return JSON.stringify(value)
    } catch {
        return '[unserializable value]'
    }
}

/** The project service client, bound to its whole contract so one reader serves every leg. */
const projectClient = () =>
    Effect.gen(function* () {
        const projects = yield* ProjectReadsPort
        return projects.effect
    })

/**
 * The YAML an operator edited, as the project service's manifest input.
 *
 * Preview and apply MUST accept exactly the same text: a preview that parsed a
 * manifest apply then refuses (or parses it differently) is a diff approval
 * that cannot be honoured. One helper is what keeps the two paths aligned.
 */
function manifestFromText(
    body: string
): Effect.Effect<DeployerManifest, ServiceManifestInvalidError> {
    return Effect.suspend(() => {
        let parsed: unknown
        try {
            parsed = Bun.YAML.parse(body)
        } catch (error) {
            return Effect.fail(
                new ServiceManifestInvalidError({
                    reason: `That is not valid YAML: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                })
            )
        }
        const manifest = deployerManifestSchema.safeParse(parsed)
        if (!manifest.success) {
            return Effect.fail(
                new ServiceManifestInvalidError({
                    reason:
                        manifest.error.issues[0]?.message ??
                        'That YAML is not a deployer manifest.',
                })
            )
        }
        return Effect.succeed(manifest.data)
    })
}

/**
 * The service History tab: config revisions, drift, the project manifest and the
 * deploy hook.
 *
 * ── WHY EVERY WRITE IS `resourceType: 'service'` ────────────────────────────
 * A dashboard write records a revision for the resource it changed. The screen
 * is a service's history, so the ledger is read for that service id; the project
 * service still proves the caller may read the owning project.
 *
 * ── WHY DRIFT IS COMPOSED ───────────────────────────────────────────────────
 * Drift is two comparisons that fail independently: the repository's declared
 * config against the running service, and the release in force against the SAVED
 * desired config for one environment (the runtime's PROJ-030 answer). Each leg
 * names its own source in `notChecked`/`denied` instead of being drawn as "no
 * drift", and the runtime leg is skipped entirely when no environment was chosen.
 */
class ServiceHistoryServiceImpl {
    revisions(serviceId: string, limit = 50) {
        return Effect.gen(function* () {
            const project = yield* projectClient()
            const answer = yield* project.configRepo.revisions({
                resourceType: 'service',
                resourceId: serviceId,
                limit,
            })
            return {
                revisions: answer.revisions.map((revision) => ({
                    id: revision.id,
                    at: revision.appliedAt,
                    author: revision.appliedBy,
                    operation: revision.operation,
                    summary:
                        revision.operation === 'rollback'
                            ? revision.rollbackOf === null
                                ? 'Restored a prior configuration'
                                : `Restored revision ${revision.rollbackOf}`
                            : 'Configuration saved',
                    parentRevisionId: revision.parentRevisionId,
                    rollbackOf: revision.rollbackOf,
                })),
            }
        })
    }

    revisionDiff(serviceId: string, revisionId: string) {
        return Effect.gen(function* () {
            const project = yield* projectClient()
            const history = yield* project.configRepo.revisions({
                resourceType: 'service',
                resourceId: serviceId,
                limit: 200,
            })
            const target = history.revisions.find(
                (revision) => revision.id === revisionId
            )
            if (target === undefined) {
                return yield* new ServiceRevisionMissingError({
                    serviceId,
                    revisionId,
                })
            }
            if (target.parentRevisionId === null) {
                return { from: null, to: target.id, changes: [] }
            }
            const diff = yield* project.configRepo.diff({
                from: target.parentRevisionId,
                to: target.id,
            })
            return {
                from: diff.from,
                to: diff.to,
                changes: diff.changes.map((change) => ({
                    path: change.path,
                    kind: change.kind,
                    redacted: change.redacted,
                    before: change.before,
                    after: change.after,
                })),
            }
        })
    }

    restoreRevision(serviceId: string, revisionId: string) {
        return Effect.gen(function* () {
            const project = yield* projectClient()
            const history = yield* project.configRepo.revisions({
                resourceType: 'service',
                resourceId: serviceId,
                limit: 200,
            })
            if (
                !history.revisions.some(
                    (revision) => revision.id === revisionId
                )
            ) {
                return yield* new ServiceRevisionMissingError({
                    serviceId,
                    revisionId,
                })
            }
            const restored = yield* project.configRepo.restore({
                revisionId,
            })
            return {
                revisionId: restored.revisionId,
                restoredRevisionId: restored.restoredRevisionId,
                skippedSecrets: restored.skippedSecrets,
                appliedAt: restored.appliedAt,
                changes: restored.changes ?? [],
                keys: restored.keys ?? [],
            }
        })
    }

    /** E07: preview a restore before applying it (exact keys + skipped secrets). */
    restorePreview(serviceId: string, revisionId: string) {
        return Effect.gen(function* () {
            const project = yield* projectClient()
            const history = yield* project.configRepo.revisions({
                resourceType: 'service',
                resourceId: serviceId,
                limit: 200,
            })
            if (
                !history.revisions.some(
                    (revision) => revision.id === revisionId
                )
            ) {
                return yield* new ServiceRevisionMissingError({
                    serviceId,
                    revisionId,
                })
            }
            const preview = yield* project.configRepo.restorePreview({
                revisionId,
            })
            return {
                targetRevisionId: preview.targetRevisionId,
                currentRevisionId: preview.currentRevisionId,
                resourceType: preview.resourceType,
                resourceId: preview.resourceId,
                changes: preview.changes,
                keys: preview.keys,
                skippedSecrets: preview.skippedSecrets,
            }
        })
    }

    drift(serviceId: string, environmentId?: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<'repository' | 'runtime'>()
            const project = yield* projectClient()
            const plan = yield* attempt(
                outcomes,
                'repository',
                project.configRepo.plan({})
            )

            const now = new Date().toISOString()
            if (plan !== null && plan.errors.length > 0) {
                outcomes.notChecked.push('repository')
            }
            const managed = plan?.projects.find(
                (entry) => entry.projectId === service.projectId
            )
            const repository =
                managed === undefined
                    ? []
                    : managed.changes
                          .filter(
                              (change) =>
                                  change.entity === 'service' &&
                                  change.name === service.name &&
                                  change.action === 'update'
                          )
                          .flatMap((change) =>
                              change.fields.map((field) => ({
                                  id: `${change.name}:${field.field}`,
                                  setting: field.field,
                                  declared: text(field.to),
                                  running: text(field.from),
                                  note: 'Declared in the repository; the running service differs.',
                                  detectedAt: now,
                              }))
                          )

            // No environment means no comparison target: the runtime is not
            // called at all, and `needed: null` says why rather than "up to date".
            const environment =
                environmentId === undefined || environmentId.length === 0
                    ? null
                    : environmentId

            // E07: the keys stored on THIS service row. Environment-layer
            // (inherited) keys are never read here; a key the runtime does
            // not report is `unknown`, never drawn as equal.
            const savedKeys: string[] = isRecord(service.environmentVariables)
                ? Object.keys(service.environmentVariables)
                : []

            let runtime: ServiceRuntimeDrift
            if (environment === null) {
                const selectReason =
                    'Select an environment to compare the running release.'
                runtime = {
                    items: [],
                    environment: null,
                    needed: null,
                    truncated: false,
                    reason: selectReason,
                    keys: unknownKeys(savedKeys, selectReason),
                    unknownReason: selectReason,
                }
            } else {
                const status = yield* attempt(
                    outcomes,
                    'runtime',
                    Effect.gen(function* () {
                        const runtimeReads = yield* RuntimeReadsPort
                        return yield* runtimeReads.effect.deployment.redeployStatus(
                            {
                                // The read builder carries its generic `id` beside the
                                // route's `serviceId`; the runtime ignores it.
                                params: { id: serviceId, serviceId },
                                query: { environment },
                            }
                        )
                    })
                )

                if (status === null) {
                    const lookupReason =
                        'The running release could not be read, so saved environment keys are unknown.'
                    runtime = {
                        items: [],
                        environment: null,
                        needed: null,
                        truncated: false,
                        reason: null,
                        keys: unknownKeys(savedKeys, lookupReason),
                        unknownReason: lookupReason,
                    }
                } else {
                    const configured = isRecord(service.providerConfig)
                        ? service.providerConfig.image
                        : undefined
                    const declaredImage =
                        typeof configured === 'string' && configured.length > 0
                            ? configured
                            : 'Configured image'

                    const isImagePath = (key: string) =>
                        key === IMAGE_CONFIG_PATH ||
                        key.endsWith(IMAGE_CONFIG_PATH)
                    const changedImage = status.changes.some(
                        (change) =>
                            change.kind === 'config' && isImagePath(change.key)
                    )

                    // The deployment in force: its sealed manifest KEYS are
                    // the running side of the E07 key comparison, and its
                    // image feeds the image row. One read serves both; a
                    // failure leaves keys `unknown` and the image `unknown`.
                    let imageRunning = 'unknown'
                    const deploymentId = status.deployedDeploymentId
                    let deployment: {
                        containerImage: string | null
                        imageDigest: string | null
                        releaseManifest?: unknown
                    } | null = null
                    if (deploymentId !== null) {
                        deployment = yield* Effect.gen(function* () {
                            const runtimeReads = yield* RuntimeReadsPort
                            return yield* runtimeReads.effect.deployment.findById(
                                { params: { id: deploymentId } }
                            )
                        }).pipe(Effect.catch(() => Effect.succeed(null)))
                        if (
                            changedImage &&
                            deployment !== null &&
                            deployment.containerImage !== null
                        ) {
                            imageRunning =
                                deployment.imageDigest === null
                                    ? deployment.containerImage
                                    : `${deployment.containerImage} · ${deployment.imageDigest}`
                        }
                    }

                    const items: ServiceRuntimeDriftItem[] = []
                    let emittedImage = false
                    for (const change of status.changes) {
                        if (change.kind === 'environment') {
                            items.push({
                                id: `runtime:environment:${change.key}`,
                                kind: 'environment',
                                setting: change.key,
                                declared: 'Saved value',
                                running: 'Release in force',
                                note: 'The saved value differs from the one the running release received.',
                                detectedAt: now,
                            })
                            continue
                        }
                        if (isImagePath(change.key)) {
                            // The image is ONE row, never an image row plus a config row.
                            if (emittedImage) continue
                            emittedImage = true
                            items.push({
                                id: 'runtime:image',
                                kind: 'image',
                                setting: 'Image',
                                declared: declaredImage,
                                running: imageRunning,
                                note: 'The configured image differs from the image the deployment in force runs.',
                                detectedAt: now,
                            })
                            continue
                        }
                        items.push({
                            id: `runtime:config:${change.key}`,
                            kind: 'config',
                            setting: change.key,
                            declared: 'Saved value',
                            running: 'Release in force',
                            note: 'The saved configuration differs from the sealed release in force; it applies on the next deploy.',
                            detectedAt: now,
                        })
                    }

                    // ── E07 key classification: saved keys vs sealed KEYS ──
                    // Direction: saved (stored on the service) → running
                    // (sealed in the deployment in force). `added` = saved,
                    // absent from the sealed release, reported changed;
                    // `removed` = sealed, absent from saved, reported
                    // changed; `changed` = both, reported changed;
                    // `unchanged` = both, not reported changed (and the
                    // change list is not truncated); everything else unknown.
                    const changedEnvKeys = new Set(
                        status.changes
                            .filter((change) => change.kind === 'environment')
                            .map((change) => change.key)
                    )
                    const sealedKeys =
                        deployment === null
                            ? null
                            : sealedEnvironmentKeys(deployment.releaseManifest)
                    const truncatedReason =
                        'The runtime change list is truncated, so keys it does not report are unknown rather than unchanged.'
                    let keys: ServiceRuntimeDriftKey[]
                    let unknownReason: string | null
                    let driftReason = status.reason
                    if (status.needed === null) {
                        const why =
                            status.reason ??
                            'The runtime could not compare the saved configuration with the running release.'
                        unknownReason = status.truncated
                            ? `${why} ${truncatedReason}`
                            : why
                        keys = unknownKeys(
                            [...savedKeys, ...changedEnvKeys],
                            why
                        )
                    } else if (sealedKeys === null) {
                        const why =
                            deploymentId === null
                                ? 'No deployment is in force, so saved environment keys cannot be compared with a running release.'
                                : deployment === null
                                  ? 'The deployment in force could not be read, so saved environment keys are unknown.'
                                  : 'The deployment in force has no sealed environment manifest, so saved environment keys are unknown.'
                        unknownReason = status.truncated
                            ? `${why} ${truncatedReason}`
                            : why
                        keys = unknownKeys(
                            [...savedKeys, ...changedEnvKeys],
                            why
                        )
                    } else {
                        const savedSet = new Set(savedKeys)
                        const universe = new Set<string>(savedKeys)
                        for (const key of changedEnvKeys) {
                            // Sealed-only keys the runtime reports as changed
                            // are `removed`; sealed-only keys it does not
                            // report belong to the environment layer.
                            if (sealedKeys.has(key)) universe.add(key)
                        }
                        const excluded = [...sealedKeys].filter(
                            (key) =>
                                !universe.has(key) && !changedEnvKeys.has(key)
                        )
                        if (excluded.length > 0) {
                            const note = `${String(excluded.length)} key(s) present only in the running release are not stored on this service and were not reported as changed; they belong to the environment layer and are excluded.`
                            driftReason = driftReason
                                ? `${driftReason} ${note}`
                                : note
                        }
                        const absentReason =
                            'The sealed release does not report this saved key and the runtime does not report it changed, so its state is unknown.'
                        keys = [...universe].sort().map((key) => {
                            const inSaved = savedSet.has(key)
                            const inSealed = sealedKeys.has(key)
                            if (changedEnvKeys.has(key)) {
                                if (inSaved && inSealed)
                                    return {
                                        key,
                                        state: 'changed' as const,
                                        reason: null,
                                    }
                                if (inSaved)
                                    return {
                                        key,
                                        state: 'added' as const,
                                        reason: null,
                                    }
                                return {
                                    key,
                                    state: 'removed' as const,
                                    reason: null,
                                }
                            }
                            if (status.truncated)
                                return {
                                    key,
                                    state: 'unknown' as const,
                                    reason: truncatedReason,
                                }
                            if (inSaved && inSealed)
                                return {
                                    key,
                                    state: 'unchanged' as const,
                                    reason: null,
                                }
                            return {
                                key,
                                state: 'unknown' as const,
                                reason: absentReason,
                            }
                        })
                        unknownReason = status.truncated
                            ? truncatedReason
                            : keys.some((row) => row.state === 'unknown')
                              ? 'Some saved keys are not reported by the sealed release or the runtime, so their state is unknown.'
                              : null
                    }

                    runtime = {
                        items,
                        environment: {
                            id: status.environmentId ?? environment,
                            name: status.environment,
                        },
                        needed: status.needed,
                        truncated: status.truncated,
                        reason: driftReason,
                        keys,
                        unknownReason,
                    }
                }
            }

            return {
                repository,
                runtime,
                notChecked: [...outcomes.notChecked],
                denied: [...outcomes.denied],
                generatedAt: now,
            }
        })
    }

    manifestForService(serviceId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }
            const project = yield* projectClient()
            const generated = yield* project.manifest.generate({
                params: {
                    // `id` is the entity param the standard `.read()` builder adds;
                    // the route is keyed by `projectId`, so both carry the same value.
                    id: service.projectId,
                    projectId: service.projectId,
                },
                query: { envValues: 'placeholder' },
            })
            return {
                text: Bun.YAML.stringify(generated.manifest),
                manifestHash: generated.manifestHash,
            }
        })
    }

    /**
     * The diff an edited manifest would cause, with no effects.
     *
     * NO environment/branch/PR/env-var input: apply re-plans the same manifest
     * with no such input either, so anything added here would change the plan
     * hash the apply is asked to approve. The project service's plan contract
     * treats an absent environment as "the file itself", never production.
     */
    previewManifestForService(serviceId: string, body: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const manifest = yield* manifestFromText(body)
            const project = yield* projectClient()
            const plan = yield* project.manifest.plan({
                params: { projectId: service.projectId },
                body: { manifest },
            })
            // A DIFF, deliberately: `resolvedConfig`, `dynamicEnvironment` and
            // `preview` would carry literal environment values into a screen
            // that only needs to show what applying would change.
            return {
                manifestHash: plan.manifestHash,
                planHash: plan.planHash,
                noop: plan.noop,
                summary: plan.summary,
                changes: plan.changes,
                issues: plan.issues,
            }
        })
    }

    applyManifestForService(
        serviceId: string,
        body: string,
        expectedPlanHash?: string
    ) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const manifest = yield* manifestFromText(body)

            const project = yield* projectClient()
            const applied = yield* project.manifest
                .apply({
                    params: { projectId: service.projectId },
                    // This screen only carries YAML; it was never told which
                    // environment to apply for, so it must not pick one.
                    body: {
                        manifest,
                        ...(expectedPlanHash === undefined
                            ? {}
                            : { expectedPlanHash }),
                    },
                })
                .pipe(
                    /**
                     * The owner's stale-plan refusal becomes a BFF error so the
                     * screen gets a stable, typed conflict instead of the
                     * project service's wording. Only `CONFLICT` is claimed;
                     * every other failure (not found, forbidden, transport) is
                     * re-failed untouched.
                     */
                    Effect.catchIf(
                        (error) =>
                            error instanceof ORPCError &&
                            error.code === 'CONFLICT',
                        () =>
                            Effect.fail(
                                new ServiceManifestStaleError({
                                    reason: 'The manifest changed since it was previewed. Preview it again and re-approve the new diff.',
                                })
                            )
                    )
                )
            return {
                appliedAt: applied.appliedAt,
                applied: applied.applied.length,
                skipped: applied.skipped.length,
            }
        })
    }

    deployHook(serviceId: string) {
        return Effect.gen(function* () {
            const project = yield* projectClient()
            const status = yield* project.service.deployHook.status({
                params: { id: serviceId, serviceId },
            })
            return {
                enabled: status.enabled,
                prefix: status.prefix,
                rotatedAt: isoOrNull(status.rotatedAt),
            }
        })
    }

    createDeployHook(serviceId: string) {
        return Effect.gen(function* () {
            const project = yield* projectClient()
            const created = yield* project.service.deployHook.create({
                params: { serviceId },
            })
            return {
                enabled: created.enabled,
                prefix: created.prefix,
                rotatedAt: isoOrNull(created.rotatedAt),
                token: created.token,
            }
        })
    }

    revokeDeployHook(serviceId: string) {
        return Effect.gen(function* () {
            const project = yield* projectClient()
            const revoked = yield* project.service.deployHook.revoke({
                params: { id: serviceId, serviceId },
            })
            return {
                enabled: revoked.enabled,
                prefix: revoked.prefix,
                rotatedAt: isoOrNull(revoked.rotatedAt),
            }
        })
    }
}

export type ServiceHistoryServiceShape = ServiceHistoryServiceImpl

export class ServiceHistoryService extends Context.Service<
    ServiceHistoryService,
    ServiceHistoryServiceShape
>()('bff/ServiceHistoryService') {
    static readonly live = ServiceHistoryServiceImpl
}
