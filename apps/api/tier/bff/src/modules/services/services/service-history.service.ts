import { ORPCError } from '@orpc/client'
import { Context, Effect } from 'effect'

import {
    deployerManifestSchema,
    type DeployerManifest,
} from '@deployer/project-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.ports'

import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import { isoOrNull } from '../../projects/projects.mappers'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ScreenReadService } from '../../shared/services/screen-read.service'
import {
    ServiceManifestInvalidError,
    ServiceManifestStaleError,
    ServiceRevisionMissingError,
} from '../services.errors'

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
 * Drift is "the running service differs from the repository", which needs the
 * service row (its project and name) and the repository plan. Those can fail
 * independently, so the plan's failure is named instead of drawn as "no drift".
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
            }
        })
    }

    drift(serviceId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            const outcomes = newOutcomes<'drift'>()
            const project = yield* projectClient()
            const plan = yield* attempt(
                outcomes,
                'drift',
                project.configRepo.plan({})
            )

            const now = new Date().toISOString()
            if (plan !== null && plan.errors.length > 0) {
                outcomes.notChecked.push('drift')
            }
            const managed = plan?.projects.find(
                (entry) => entry.projectId === service.projectId
            )
            const items =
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

            return {
                items,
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
