import { Context, Effect, Stream } from 'effect'

import type {
    BuildAttempt,
    BuildAttemptListQuery,
    BuildArtifact,
    BuildArtifactList,
    BuildArtifactListQuery,
    BuildLogsQuery,
    BuildRegistryCredentialSave,
    BuildRegistryDeleteTagQuery,
    BuildRegistryGcBody,
    BuildRegistryImageInspectQuery,
    BuildRegistryImageListQuery,
    BuildVulnerabilitiesQuery,
} from '@deployer/bff-contracts/modules/builds'
import { standardErrorActions } from '@deployer/orpc-utils'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import { buildsContract } from '@deployer/runtime-contracts/modules/builds'
import { projectRegistryContract } from '@deployer/runtime-contracts/modules/registry/index'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { BuildsClientsPort } from '../builds.clients.port'

const ARTIFACT_SCAN_LIMIT = 100

function runtimeClients() {
    return Effect.gen(function* () {
        const clients = yield* BuildsClientsPort
        return {
            builds: clients.bindEffect('runtime', buildsContract),
            registry: clients.bindEffect('runtime', projectRegistryContract),
        }
    })
}

function assertProjectScope(projectId: string) {
    return Effect.gen(function* () {
        const screenRead = yield* ScreenReadService
        yield* screenRead.findProject(projectId)
    })
}

/** The attempt scope a screen may open: a project, a service, or an operator-only ad-hoc build. */
function assertAttemptScope(
    attempt: Pick<BuildAttempt, 'projectId' | 'serviceId'>,
    platformOperator: boolean
) {
    return Effect.gen(function* () {
        const screenRead = yield* ScreenReadService
        if (attempt.projectId !== null) {
            yield* screenRead.findProject(attempt.projectId)
            return
        }
        if (attempt.serviceId !== null) {
            yield* screenRead.findService(attempt.serviceId)
            return
        }
        if (platformOperator) return
        return yield* Effect.fail(
            standardErrorActions.FORBIDDEN(
                'This build is not attached to a project or service; only a platform operator may read it.'
            )
        )
    })
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * C05 — the builds screen's forwarding surface.
 *
 * The runtime owns the attempt ledger, the log stream, the artifact evidence and
 * the registry. This service forwards the exact input and output; it never
 * reshapes a registry secret (the runtime's read model already carries
 * `hasPassword` only) and never invents a scan verdict.
 *
 * ── WHY IT RE-CHECKS SCOPE ──────────────────────────────────────────────────
 * A stream has no later checkpoint at which to deny, so `logStream` resolves the
 * attempt and proves the caller's project/service access BEFORE subscribing.
 * List reads with no project filter are operator-only: the runtime cannot know
 * which projects the caller may see.
 *
 * ── WHY THE ARTIFACT IS COMPOSED HERE ──────────────────────────────────────
 * The registry inspect answers what the REGISTRY holds; the build-attempt ledger
 * answers what this platform built. The BFF joins them by digest, so a registry
 * panel never has to pretend a digest was built here.
 */
export type BuildsServiceShape = BuildsServiceImpl

class BuildsServiceImpl {
    attempts(query: BuildAttemptListQuery, platformOperator: boolean) {
        return Effect.gen(function* () {
            const { builds } = yield* runtimeClients()
            if (query.projectId !== undefined) {
                yield* assertProjectScope(query.projectId)
            } else if (!platformOperator) {
                return yield* Effect.fail(
                    standardErrorActions.FORBIDDEN(
                        'Name a project, or ask a platform operator: this list is not tenant-wide.'
                    )
                )
            }
            return yield* builds.attempts({ query })
        })
    }

    attempt(id: string, platformOperator: boolean) {
        return Effect.gen(function* () {
            const { builds } = yield* runtimeClients()
            const attempt = yield* builds.attempt({ params: { id } })
            yield* assertAttemptScope(attempt, platformOperator)
            return attempt
        })
    }

    logs(id: string, query: BuildLogsQuery, platformOperator: boolean) {
        return Effect.gen(function* () {
            const { builds } = yield* runtimeClients()
            const attempt = yield* builds.attempt({ params: { id } })
            yield* assertAttemptScope(attempt, platformOperator)
            return yield* builds.logs({ params: { id }, query })
        })
    }

    /**
     * The live tail. The observable becomes an Effect Stream exactly like
     * `service-observability.service.ts`; each line already carries `seq`, so the
     * SSE event id lets `Last-Event-ID` resume.
     */
    logStream(
        id: string,
        query: Pick<BuildLogsQuery, 'afterSeq'>,
        platformOperator: boolean
    ) {
        return Effect.gen(function* () {
            const { builds } = yield* runtimeClients()
            const attempt = yield* builds.attempt({ params: { id } })
            yield* assertAttemptScope(attempt, platformOperator)
            const observable = yield* builds.logStream({
                params: { id },
                query,
            })
            return Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(observable),
                (error) => error
            )
        })
    }

    artifacts(query: BuildArtifactListQuery, platformOperator: boolean) {
        return Effect.gen(function* () {
            const { builds } = yield* runtimeClients()
            if (query.projectId !== undefined) {
                yield* assertProjectScope(query.projectId)
            } else if (!platformOperator) {
                return yield* Effect.fail(
                    standardErrorActions.FORBIDDEN(
                        'Name a project, or ask a platform operator: this list is not tenant-wide.'
                    )
                )
            }
            return yield* builds.artifacts({ query })
        })
    }

    artifact(id: string, platformOperator: boolean) {
        return Effect.gen(function* () {
            const { builds } = yield* runtimeClients()
            const artifact = yield* builds.artifact({ params: { id } })
            if (artifact.projectId !== null) {
                yield* assertProjectScope(artifact.projectId)
            } else if (!platformOperator) {
                return yield* Effect.fail(
                    standardErrorActions.FORBIDDEN(
                        'This artifact is not attached to a project; only a platform operator may read it.'
                    )
                )
            }
            return artifact
        })
    }

    capabilities() {
        return Effect.gen(function* () {
            const { builds } = yield* runtimeClients()
            return yield* builds.capabilities({})
        })
    }

    // ─── Registry ────────────────────────────────────────────────────────────

    registryCredentials(projectId: string) {
        return Effect.gen(function* () {
            yield* assertProjectScope(projectId)
            const { registry } = yield* runtimeClients()
            return yield* registry.credentials({ query: { projectId } })
        })
    }

    saveRegistryCredential(
        input: BuildRegistryCredentialSave & { readonly id?: string }
    ) {
        return Effect.gen(function* () {
            yield* assertProjectScope(input.projectId)
            const { registry } = yield* runtimeClients()
            // Forwarded verbatim: the runtime seals the secret and answers the
            // read model. The BFF never sees or reshapes the password.
            return yield* registry.saveCredential(input)
        })
    }

    removeRegistryCredential(projectId: string, id: string) {
        return Effect.gen(function* () {
            yield* assertProjectScope(projectId)
            const { registry } = yield* runtimeClients()
            return yield* registry.removeCredential({
                params: { id },
                query: { projectId },
            })
        })
    }

    registryImages(query: BuildRegistryImageListQuery) {
        return Effect.gen(function* () {
            yield* assertProjectScope(query.projectId)
            const { registry } = yield* runtimeClients()
            return yield* registry.images({ query })
        })
    }

    registryImage(query: BuildRegistryImageInspectQuery) {
        return Effect.gen(function* () {
            yield* assertProjectScope(query.projectId)
            const { registry, builds } = yield* runtimeClients()
            const image = yield* registry.image({ query })
            if (image.image.digest === null) return image
            // The runtime's inspect is registry-only; the artifact ledger is the
            // builds module's. Join by digest and degrade honestly if it is down.
            const artifact = yield* builds
                .artifacts({
                    query: {
                        projectId: query.projectId,
                        ...(image.image.serviceId === null
                            ? {}
                            : { serviceId: image.image.serviceId }),
                        limit: ARTIFACT_SCAN_LIMIT,
                    },
                })
                .pipe(
                    Effect.map(
                        (page: BuildArtifactList): BuildArtifact | null =>
                            page.artifacts.find(
                                (entry) => entry.digest === image.image.digest
                            ) ?? null
                    ),
                    Effect.catch((error: unknown) =>
                        Effect.as(
                            Effect.logWarning(
                                `Build artifact lookup failed for digest ${image.image.digest ?? ''}: ${reasonOf(error)}`
                            ),
                            null
                        )
                    )
                )
            return {
                ...image,
                artifact: image.artifact ?? artifact,
            }
        })
    }

    deleteRegistryTag(query: BuildRegistryDeleteTagQuery) {
        return Effect.gen(function* () {
            yield* assertProjectScope(query.projectId)
            const { registry } = yield* runtimeClients()
            return yield* registry.deleteTag({ params: {}, query })
        })
    }

    registryGc(body: BuildRegistryGcBody) {
        return Effect.gen(function* () {
            yield* assertProjectScope(body.projectId)
            const { registry } = yield* runtimeClients()
            return yield* registry.gc(body)
        })
    }

    vulnerabilities(query: BuildVulnerabilitiesQuery) {
        return Effect.gen(function* () {
            yield* assertProjectScope(query.projectId)
            const { registry } = yield* runtimeClients()
            return yield* registry.vulnerabilities({ query })
        })
    }
}

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class BuildsService extends Context.Service<
    BuildsService,
    BuildsServiceShape
>()('bff/BuildsService') {
    static readonly live = BuildsServiceImpl
}
