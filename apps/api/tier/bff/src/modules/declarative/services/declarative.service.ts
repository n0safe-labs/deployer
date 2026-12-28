import { Context, Effect } from 'effect'

import type { DeclarativeEnvironmentsList } from '@deployer/bff-contracts/modules/declarative'
import {
    declarativeContract as projectDeclarativeContract,
    type DeclarativeApplyInput,
    type DeclarativeEnvironmentCloneInput,
    type DeclarativeEnvironmentPauseInput,
    type DeclarativeHistoryQuery,
    type DeclarativePlanInput,
    type DeclarativeSecretCreateInput,
    type MatrixCopyInput,
    type MatrixPreviewInput,
    type MatrixSaveInput,
} from '@deployer/project-contracts/modules/declarative/index'
import { projectContract } from '@deployer/project-contracts/modules/project/index'
import { deploymentContract } from '@deployer/runtime-contracts'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { DeclarativeClientsPort } from '../declarative.clients.port'

/** The page size the project list is walked with: its contract maximum. */
const PROJECT_PAGE_SIZE = 100

/**
 * Declarative configuration — the edge over the project service's declarative
 * contract, plus the two compositions only the edge can make.
 *
 * ── WHAT IS FORWARDED, AND WHY ──────────────────────────────────────────────
 * Plan, apply, drift, history, the secret registry, the matrix and the
 * environment clone/pause are the project service's own procedures with the
 * project service's own schemas (the BFF contract reuses them verbatim), so
 * they forward 1:1. The rules that must not be re-decided here travel inside
 * the bodies and are never rewritten:
 *
 *   - `apply` carries the required `expectedPlanHash`; a stale hash comes
 *     back as the owner's typed refusal, unchanged.
 *   - a matrix `save` carries the preview's `expectedHash`, unchanged.
 *   - a matrix `copy` and an environment `clone` carry `dryRun` exactly as
 *     the caller sent it (their contract schemas default it to `true`, so an
 *     omitted flag already arrives as a preview).
 *   - a secret body is a pointer to an existing variable, never a value; a
 *     matrix row's `value` is write-only and goes only to the owner in the
 *     request body. Nothing here logs an input, so no value can reach a log
 *     line from this module.
 *
 * ── THE PAUSE CONFIRMATION IS RE-ASSERTED ───────────────────────────────────
 * The BFF schema already requires `confirm: true`, but the body is rebuilt
 * with the literal at this edge (the previews module's pattern) so a future
 * contract change cannot turn a missing confirmation into a silent pause.
 *
 * ── THE TWO COMPOSITIONS ────────────────────────────────────────────────────
 * `environments.list` walks the project list (filtered to one project when
 * the query names one) and reads each project's environments, degrading a
 * failed project read to that project's id in `notChecked` — never to an
 * empty claim that the project has no environments. A failed project list
 * degrades the whole source the same way. `environments.promote` is the
 * runtime's deployment promote: the route's environment is the target, the
 * body's deployment is the source, and `note` becomes the runtime's
 * `reason`. The runtime keeps the ledger and the approval rule; its answer
 * (including an awaiting-approval status) returns untouched.
 */
class DeclarativeServiceImpl {
    plan(input: { params: { projectId: string }; body: DeclarativePlanInput }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .plan(input)
        })
    }

    apply(input: {
        params: { projectId: string }
        body: DeclarativeApplyInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .apply(input)
        })
    }

    drift(input: { params: { projectId: string } }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            // The project contract's `read()` builder merges its default
            // entity `id` param into the inferred params type alongside
            // `projectId` (the BFF contract declares only `projectId`). The
            // `id` is not a path placeholder, so it never reaches the
            // project service; it is supplied here to satisfy the client
            // type until the project contract passes `idFieldName` explicitly.
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .drift({
                    params: {
                        projectId: input.params.projectId,
                        id: input.params.projectId,
                    },
                })
        })
    }

    history(input: {
        params: { projectId: string }
        query: DeclarativeHistoryQuery
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .history(input)
        })
    }

    secretList(input: { params: { projectId: string } }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .secrets.list(input)
        })
    }

    secretCreate(input: {
        params: { projectId: string }
        body: DeclarativeSecretCreateInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .secrets.create(input)
        })
    }

    secretRemove(input: { params: { projectId: string; name: string } }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            // Same phantom builder `id` as `drift` above (here typed from
            // the binding schema); the secret `name` is the identifier this
            // operation removes, and `id` is not a path placeholder.
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .secrets.remove({
                    params: {
                        projectId: input.params.projectId,
                        name: input.params.name,
                        id: input.params.name,
                    },
                })
        })
    }

    matrixRead(input: { params: { projectId: string } }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            // Phantom builder `id` param, as in `drift` above.
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .matrix.read({
                    params: {
                        projectId: input.params.projectId,
                        id: input.params.projectId,
                    },
                })
        })
    }

    matrixPreview(input: {
        params: { projectId: string }
        body: MatrixPreviewInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .matrix.preview(input)
        })
    }

    matrixSave(input: {
        params: { projectId: string }
        body: MatrixSaveInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            // Phantom builder `id` param, as in `drift` above; the body
            // (including its required `expectedHash`) forwards unchanged.
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .matrix.save({
                    params: {
                        projectId: input.params.projectId,
                        id: input.params.projectId,
                    },
                    body: input.body,
                })
        })
    }

    matrixCopy(input: {
        params: { projectId: string }
        body: MatrixCopyInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .matrix.copy(input)
        })
    }

    /**
     * Every environment the caller can read, across projects.
     *
     * The project list is the selector's source; each project's environments
     * are read independently and concurrently. A failed per-project read
     * names that project in `notChecked` (its id) — the section pattern the
     * template reads use — and a failed project list names the whole source
     * (`project list`), so an empty table is never mistaken for "no
     * environments". Failure text is logged by `optional`, never copied into
     * the payload.
     */
    environmentsList(input: {
        query?: { projectId?: string | undefined } | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            const projectsClient = clients.bindEffect('project', projectContract)
            const sections: Section[] = []

            const wantedProjectId = input.query?.projectId
            const projects: { id: string; name: string }[] = []
            let offset = 0
            let listFailed = false
            for (;;) {
                const page = yield* optional(
                    sections,
                    'project list',
                    projectsClient.list({
                        query: {
                            limit: PROJECT_PAGE_SIZE,
                            offset,
                            sortBy: 'createdAt',
                            sortDirection: 'asc',
                            ...(wantedProjectId === undefined
                                ? {}
                                : {
                                      filter: {
                                          id: {
                                              operator: 'eq' as const,
                                              value: wantedProjectId,
                                          },
                                      },
                                  }),
                        },
                    })
                )
                if (page === null) {
                    listFailed = true
                    break
                }
                for (const project of page.data) {
                    projects.push({ id: project.id, name: project.name })
                }
                if (!page.meta.hasMore || page.data.length === 0) break
                offset += page.data.length
            }

            const generatedAt = new Date().toISOString()
            if (listFailed) {
                const view: DeclarativeEnvironmentsList = {
                    projects: [],
                    items: [],
                    notChecked: ['project list'],
                    generatedAt,
                }
                return view
            }

            const reads = yield* Effect.all(
                projects.map((project) =>
                    optional(
                        sections,
                        project.id,
                        projectsClient.listEnvironments({
                            params: { id: project.id },
                            query: {},
                        })
                    ).pipe(Effect.map((answer) => ({ project, answer })))
                ),
                { concurrency: 'unbounded' }
            )

            const items: DeclarativeEnvironmentsList['items'] = []
            const notChecked: string[] = []
            for (const { project, answer } of reads) {
                if (answer === null) {
                    notChecked.push(project.id)
                    continue
                }
                for (const environment of answer.environments) {
                    items.push({
                        projectId: environment.projectId,
                        projectName: project.name,
                        id: environment.id,
                        name: environment.name,
                        slug: environment.slug,
                        kind: environment.kind,
                        active: environment.isActive,
                        requireApproval: environment.requireApproval,
                        status: environment.status,
                    })
                }
            }

            const view: DeclarativeEnvironmentsList = {
                projects,
                items,
                notChecked,
                generatedAt,
            }
            return view
        })
    }

    environmentClone(input: {
        params: { projectId: string; environmentId: string }
        body: DeclarativeEnvironmentCloneInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .environments.clone(input)
        })
    }

    environmentPause(input: {
        params: { projectId: string; environmentId: string }
        body: DeclarativeEnvironmentPauseInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            return yield* clients
                .bindEffect('project', projectDeclarativeContract)
                .environments.pause({
                    // Phantom builder `id` param, as in `drift` above; the
                    // environment being paused is the update target.
                    params: {
                        projectId: input.params.projectId,
                        environmentId: input.params.environmentId,
                        id: input.params.environmentId,
                    },
                    body: { paused: input.body.paused, confirm: true },
                })
        })
    }

    /**
     * Promote a successful deployment into the route's environment.
     *
     * The runtime's promote keeps the ledger and the approval rule; this edge
     * only translates the screen's vocabulary onto it (`deploymentId` is the
     * runtime's path id, the route environment is its body target, `note` is
     * its `reason`) and returns its answer untouched.
     */
    environmentPromote(input: {
        params: { projectId: string; environmentId: string }
        body: { deploymentId: string; note?: string | undefined }
    }) {
        return Effect.gen(function* () {
            const clients = yield* DeclarativeClientsPort
            const deployments = clients.bindEffect('runtime', deploymentContract)
            return yield* deployments.promote({
                params: { id: input.body.deploymentId },
                body: {
                    environmentId: input.params.environmentId,
                    ...(input.body.note === undefined
                        ? {}
                        : { reason: input.body.note }),
                },
            })
        })
    }
}

export type DeclarativeServiceShape = DeclarativeServiceImpl

export class DeclarativeService extends Context.Service<
    DeclarativeService,
    DeclarativeServiceShape
>()('bff/DeclarativeService') {
    static readonly live = DeclarativeServiceImpl
}
