import { Context, Effect } from 'effect'

import { deployerManifestSchema } from '@deployer/project-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.ports'

import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import { isoOrNull } from '../../projects/projects.mappers'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import { ScreenReadService } from '../../shared/services/screen-read.service'
import {
    ServiceManifestInvalidError,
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

    applyManifestForService(serviceId: string, body: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }

            let parsed: unknown
            try {
                parsed = Bun.YAML.parse(body)
            } catch (error) {
                return yield* new ServiceManifestInvalidError({
                    reason: `That is not valid YAML: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                })
            }
            const manifest = deployerManifestSchema.safeParse(parsed)
            if (!manifest.success) {
                return yield* new ServiceManifestInvalidError({
                    reason:
                        manifest.error.issues[0]?.message ??
                        'That YAML is not a deployer manifest.',
                })
            }

            const project = yield* projectClient()
            const applied = yield* project.manifest.apply({
                params: { projectId: service.projectId },
                // This screen only carries YAML; it was never told which
                // environment to apply for, so it must not pick one.
                body: { manifest: manifest.data },
            })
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
