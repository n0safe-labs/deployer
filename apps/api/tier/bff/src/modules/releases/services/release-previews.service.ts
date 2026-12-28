import { Context, Effect } from 'effect'

import type {
    ReleasePreview,
    ReleasePreviewList,
    ReleasePreviewResult,
} from '@deployer/bff-contracts'
import { previewsContract } from '@deployer/fleet-contracts'

import {
    optional,
    ScreenReadService,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { ReleasesClientsPort } from '../releases.clients.port'

/** Projects whose previews one page reads; a workspace with more shows the first page and says so nowhere else. */
const PROJECT_WINDOW = 100

const iso = (value: string | Date): string => new Date(value).toISOString()

/**
 * Preview environments across projects.
 *
 * ── WHY THIS FANS OUT PER PROJECT ───────────────────────────────────────────
 * Fleet owns the preview lifecycle and lists previews per project only. One call per project is
 * the whole read model; a project whose read fails is COUNTED (`unreadProjects`) instead of being
 * folded into an empty list, so "no previews" is only ever said about projects that answered.
 *
 * ── WHY THE DESTROY CONFIRMATION IS SET HERE ────────────────────────────────
 * Fleet refuses a destroy without `confirm: true` so a client cannot do it by accident. The
 * dashboard asks the person first (a confirm dialog naming the preview); the BFF then states the
 * confirmation fleet requires. Fleet remains the authority on whether the caller may destroy.
 */
class ReleasePreviewsServiceImpl {
    list(projectId: string | undefined) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const clients = yield* ReleasesClientsPort
            const previews = clients.bindEffect('fleet', previewsContract)
            const sections: Section[] = []

            let projects: { id: string; name: string }[] | null
            if (projectId === undefined) {
                const page = yield* optional(
                    sections,
                    'projects',
                    reads.listProjects({ limit: PROJECT_WINDOW, offset: 0 })
                )
                projects = page === null ? null : page.data
            } else {
                const found = yield* optional(
                    sections,
                    'projects',
                    reads.findProject(projectId)
                )
                projects = found === null ? null : [found]
            }

            if (projects === null) {
                const unread: ReleasePreviewList = {
                    items: [],
                    notChecked: ['projects'],
                    unreadProjects: 0,
                    generatedAt: new Date().toISOString(),
                }
                return unread
            }

            const perProject = yield* Effect.all(
                projects.map((project) =>
                    Effect.gen(function* () {
                        const own: Section[] = []
                        const answer = yield* optional(
                            own,
                            project.id,
                            previews.listProjectPreviews({
                                params: { projectId: project.id },
                            })
                        )
                        return { project, answer }
                    })
                ),
                { concurrency: 4 }
            )

            const items: ReleasePreview[] = perProject.flatMap(
                ({ project, answer }) =>
                    (answer?.previews ?? []).map((preview) => ({
                        id: preview.id,
                        host: preview.fullDomain,
                        projectId: project.id,
                        projectName: project.name,
                        serviceName: preview.serviceName,
                        releaseId: preview.deploymentId,
                        releaseStatus: preview.deploymentStatus,
                        provisioning: preview.provisioningStatus,
                        provisioningError: preview.provisioningError,
                        isActive: preview.isActive,
                        webhookTriggered: preview.webhookTriggered,
                        expiresAt:
                            preview.expiresAt === null
                                ? null
                                : iso(preview.expiresAt),
                        pullRequestUrl: preview.pullRequestUrl,
                        branch: preview.branchName,
                        createdAt: iso(preview.createdAt),
                    }))
            )
            items.sort(
                (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
            )

            const unreadProjects = perProject.filter(
                ({ answer }) => answer === null
            ).length
            const result: ReleasePreviewList = {
                items,
                notChecked: unreadProjects > 0 ? ['previews'] : [],
                unreadProjects,
                generatedAt: new Date().toISOString(),
            }
            return result
        })
    }

    /** Push a preview's expiry out by `hours`. */
    extend(id: string, hours: number) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const previews = clients.bindEffect('fleet', previewsContract)
            const done = yield* previews.extendPreview({
                params: { previewId: id },
                body: { hours },
            })
            const result: ReleasePreviewResult = {
                id: done.previewId,
                expiresAt: done.expiresAt,
                destroyed: done.destroyed,
                alreadyGone: done.alreadyGone,
            }
            return result
        })
    }

    /** Remove a preview's route, DNS, resource and row. */
    destroy(id: string, reason: string | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ReleasesClientsPort
            const previews = clients.bindEffect('fleet', previewsContract)
            const done = yield* previews.destroyPreview({
                params: { previewId: id },
                body: {
                    confirm: true as const,
                    ...(reason === undefined ? {} : { reason }),
                },
            })
            const result: ReleasePreviewResult = {
                id: done.previewId,
                expiresAt: done.expiresAt,
                destroyed: done.destroyed,
                alreadyGone: done.alreadyGone,
            }
            return result
        })
    }
}

export type ReleasePreviewsServiceShape = ReleasePreviewsServiceImpl

export class ReleasePreviewsService extends Context.Service<
    ReleasePreviewsService,
    ReleasePreviewsServiceShape
>()('bff/ReleasePreviewsService') {
    static readonly live = ReleasePreviewsServiceImpl
}
