/**
 * GitLab Apps Controller
 *
 * CRUD for GitLab account configurations stored in the database.
 * A GitLab account is an instance URL + a personal/project access token
 * (no OAuth app manifest — unlike GitHub) plus the optional webhook secret.
 * Managed through the web UI.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'
import z from 'zod/v4'

import { providersContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Registry } from '@/core/access/fleet.resources'
import { FleetConflict, FleetInvalid, FleetNotFound } from '@/core/fleet.errors'
import {
    PublicAccessPoint,
    type PublicAccessPointShape,
} from '@/core/ports/public-access-point.port'

import {
    GitlabAppsStore,
    type GitlabLastDelivery,
} from '../repositories/gitlab-apps.repository'

/** GitLab instance URL must be an http(s) URL. */
const URL_SCHEMA = z.url()

/** An account stores an access token: changing one is platform-admin work, reading the catalog is operational. */
const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator']
const CODE_ADMIN_ROLES = ['superAdmin', 'admin']

type GitlabAccountRow = {
    id: string
    name: string
    url: string
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}

/** The one place the account DTO is built, so list/create/update cannot drift. */
function toGitlabAppDto(
    row: GitlabAccountRow,
    status: {
        webhookConfigured: boolean
        webhookUrl: string | null
        lastDelivery: GitlabLastDelivery | null
        lastPreviewUrl: string | null
    }
) {
    return {
        id: row.id,
        name: row.name,
        url: row.url,
        isActive: row.isActive,
        webhookConfigured: status.webhookConfigured,
        webhookUrl: status.webhookUrl,
        lastDelivery:
            status.lastDelivery === null
                ? null
                : {
                      deliveryId: status.lastDelivery.deliveryId,
                      event: status.lastDelivery.event,
                      receivedAt: status.lastDelivery.receivedAt.toISOString(),
                  },
        lastPreviewUrl: status.lastPreviewUrl,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/** The public webhook address GitLab should POST to, or null without a public access point. */
const readWebhookUrl = (accessPoint: PublicAccessPointShape) =>
    accessPoint.getAccessPoint().pipe(
        Effect.map((state) =>
            state.configured && state.publicUrl
                ? `${state.publicUrl.replace(/\/+$/, '')}/webhooks/gitlab`
                : null
        ),
        Effect.catch(() => Effect.succeed(null))
    )

@Controller()
export class GitlabAppsController {
    @Implement(providersContract.code.gitlab.list)
    list() {
        return procedure(providersContract.code.gitlab.list)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* () {
                const apps = yield* GitlabAppsStore
                const accessPoint = yield* PublicAccessPoint
                const rows = yield* apps.list()
                const webhookUrl = yield* readWebhookUrl(accessPoint)

                const appsOut = yield* Effect.forEach(
                    rows,
                    (row) =>
                        Effect.gen(function* () {
                            const lastDelivery = yield* apps.findLastDelivery(
                                row.id
                            )
                            const lastPreviewUrl =
                                yield* apps.findLastPreviewUrl(row.url)
                            return toGitlabAppDto(row, {
                                webhookConfigured: row.webhookConfigured,
                                webhookUrl,
                                lastDelivery,
                                lastPreviewUrl,
                            })
                        }),
                    { concurrency: 4 }
                )

                return {
                    apps: appsOut,
                    total: rows.length,
                }
            })
    }

    @Implement(providersContract.code.gitlab.create)
    create() {
        return procedure(providersContract.code.gitlab.create)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* GitlabAppsStore
                const accessPoint = yield* PublicAccessPoint
                const row = yield* Effect.gen(function* () {
                    const urlCheck = URL_SCHEMA.safeParse(input.url)
                    if (!urlCheck.success) {
                        return yield* new FleetInvalid({
                            reason: `Invalid GitLab URL: ${input.url}`,
                        })
                    }

                    // Name uniqueness (409).
                    const dup = yield* apps.findByName(input.name)
                    if (dup) {
                        return yield* new FleetConflict({
                            reason: `A GitLab account named '${input.name}' already exists`,
                        })
                    }

                    const created = yield* apps.create({
                        name: input.name,
                        url: input.url,
                        accessToken: input.accessToken,
                        ...(input.webhookSecret === undefined
                            ? {}
                            : { webhookSecret: input.webhookSecret }),
                    })
                    if (!created) {
                        return yield* new FleetInvalid({
                            reason: 'Failed to create GitLab account',
                        })
                    }
                    return created
                })
                const webhookUrl = yield* readWebhookUrl(accessPoint)

                return toGitlabAppDto(row, {
                    webhookConfigured: row.webhookSecret !== null,
                    webhookUrl,
                    lastDelivery: null,
                    lastPreviewUrl: null,
                })
            })
    }

    @Implement(providersContract.code.gitlab.update)
    update() {
        return procedure(providersContract.code.gitlab.update)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* GitlabAppsStore
                const accessPoint = yield* PublicAccessPoint
                const body = input.body ?? {}
                const existing = yield* apps.findById(input.params.id)
                if (!existing) {
                    return yield* new FleetNotFound({
                        reason: `GitLab account '${input.params.id}' not found`,
                    })
                }
                if (body.url !== undefined) {
                    const urlCheck = URL_SCHEMA.safeParse(body.url)
                    if (!urlCheck.success) {
                        return yield* new FleetInvalid({
                            reason: `Invalid GitLab URL: ${body.url}`,
                        })
                    }
                }
                if (body.name !== undefined && body.name !== existing.name) {
                    const dup = yield* apps.findByName(body.name)
                    if (dup && dup.id !== existing.id) {
                        return yield* new FleetConflict({
                            reason: `A GitLab account named '${body.name}' already exists`,
                        })
                    }
                }

                const updated = yield* apps.updateById(existing.id, {
                    ...(body.name === undefined ? {} : { name: body.name }),
                    ...(body.url === undefined ? {} : { url: body.url }),
                    ...(body.accessToken === undefined
                        ? {}
                        : { accessToken: body.accessToken }),
                    ...(body.webhookSecret === undefined
                        ? {}
                        : { webhookSecret: body.webhookSecret }),
                })
                if (!updated) {
                    return yield* new FleetInvalid({
                        reason: 'Failed to update GitLab account',
                    })
                }

                const [lastDelivery, lastPreviewUrl, webhookUrl] =
                    yield* Effect.all(
                        [
                            apps.findLastDelivery(updated.id),
                            apps.findLastPreviewUrl(updated.url),
                            readWebhookUrl(accessPoint),
                        ] as const,
                        { concurrency: 'unbounded' }
                    )
                return toGitlabAppDto(updated, {
                    webhookConfigured: updated.webhookSecret !== null,
                    webhookUrl,
                    lastDelivery,
                    lastPreviewUrl,
                })
            })
    }

    @Implement(providersContract.code.gitlab.delete)
    delete() {
        return procedure(providersContract.code.gitlab.delete)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* GitlabAppsStore
                const id = input.params.id
                return yield* Effect.gen(function* () {
                    const removed = yield* apps.deleteById(id)
                    if (!removed) {
                        return yield* new FleetNotFound({
                            reason: `GitLab account '${id}' not found`,
                        })
                    }
                    return { success: true }
                })
            })
    }
}
