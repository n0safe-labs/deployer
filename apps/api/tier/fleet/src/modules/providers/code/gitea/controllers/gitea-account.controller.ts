/**
 * Gitea Apps Controller
 *
 * CRUD for Gitea account configurations stored in the database.
 * A Gitea account is an instance URL + a personal/project access token
 * (no OAuth app manifest — unlike GitHub) plus the optional webhook secret.
 * The token is validated against `GET /api/v1/user` on create and whenever the
 * URL or token changes; the login Gitea answers is stored for git-over-HTTP
 * clone authentication.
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
    GiteaAppsStore,
    type GiteaLastDelivery,
} from '../repositories/gitea-apps.repository'
import { GiteaApi } from '../services/gitea-api/gitea-api.service'

/** Gitea instance URLs are http(s); anything else cannot be called. */
const INSTANCE_URL_SCHEMA = z.url()

/** An account stores an access token: changing one is platform-admin work, reading the catalog is operational. */
const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator']
const CODE_ADMIN_ROLES = ['superAdmin', 'admin']

type GiteaAccountRow = {
    id: string
    name: string
    url: string
    username: string | null
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}

/** The one place the account DTO is built, so list/create/update cannot drift. */
function toGiteaAppDto(
    row: GiteaAccountRow,
    status: {
        webhookConfigured: boolean
        webhookUrl: string | null
        lastDelivery: GiteaLastDelivery | null
        lastPreviewUrl: string | null
    }
) {
    return {
        id: row.id,
        name: row.name,
        url: row.url,
        username: row.username,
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

/** The public webhook address Gitea should POST to, or null without a public access point. */
const readWebhookUrl = (accessPoint: PublicAccessPointShape) =>
    accessPoint.getAccessPoint().pipe(
        Effect.map((state) =>
            state.configured && state.publicUrl
                ? `${state.publicUrl.replace(/\/+$/, '')}/webhooks/gitea`
                : null
        ),
        Effect.catch(() => Effect.succeed(null))
    )

/**
 * Normalize the instance root: no trailing slash, no query/fragment, no
 * embedded credentials. A Gitea install may live under a subpath, so the path
 * is kept.
 */
function normalizeInstanceUrl(value: string): string | null {
    const check = INSTANCE_URL_SCHEMA.safeParse(value.trim())
    if (!check.success) return null
    try {
        const url = new URL(value.trim())
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        if (url.username !== '' || url.password !== '') return null
        if (url.search !== '' || url.hash !== '') return null
        const path = url.pathname.replace(/\/+$/, '')
        return `${url.origin}${path === '/' ? '' : path}`
    } catch {
        return null
    }
}

@Controller()
export class GiteaAppsController {
    @Implement(providersContract.code.gitea.list)
    list() {
        return procedure(providersContract.code.gitea.list)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* () {
                const apps = yield* GiteaAppsStore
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
                            return toGiteaAppDto(row, {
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

    @Implement(providersContract.code.gitea.create)
    create() {
        return procedure(providersContract.code.gitea.create)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* GiteaAppsStore
                const api = yield* GiteaApi
                const accessPoint = yield* PublicAccessPoint
                const row = yield* Effect.gen(function* () {
                    const url = normalizeInstanceUrl(input.url)
                    if (url === null) {
                        return yield* new FleetInvalid({
                            reason: `Invalid Gitea URL: ${input.url}`,
                        })
                    }
                    const accessToken = input.accessToken.trim()
                    if (accessToken === '') {
                        return yield* new FleetInvalid({
                            reason: 'Gitea access token is required',
                        })
                    }

                    // Name uniqueness (409).
                    const dup = yield* apps.findByName(input.name)
                    if (dup) {
                        return yield* new FleetConflict({
                            reason: `A Gitea account named '${input.name}' already exists`,
                        })
                    }

                    // URL + token validation: the API answers with the token's login.
                    const identity = yield* api.validateAccount({
                        url,
                        accessToken,
                    })

                    const created = yield* apps.create({
                        name: input.name,
                        url,
                        username: identity.login,
                        accessToken,
                        ...(input.webhookSecret === undefined
                            ? {}
                            : { webhookSecret: input.webhookSecret }),
                    })
                    if (!created) {
                        return yield* new FleetInvalid({
                            reason: 'Failed to create Gitea account',
                        })
                    }
                    return created
                })
                const webhookUrl = yield* readWebhookUrl(accessPoint)

                return toGiteaAppDto(row, {
                    webhookConfigured: row.webhookSecret !== null,
                    webhookUrl,
                    lastDelivery: null,
                    lastPreviewUrl: null,
                })
            })
    }

    @Implement(providersContract.code.gitea.update)
    update() {
        return procedure(providersContract.code.gitea.update)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* GiteaAppsStore
                const api = yield* GiteaApi
                const accessPoint = yield* PublicAccessPoint
                const body = input.body ?? {}
                const existing = yield* apps.findById(input.params.id)
                if (!existing) {
                    return yield* new FleetNotFound({
                        reason: `Gitea account '${input.params.id}' not found`,
                    })
                }

                const url =
                    body.url === undefined
                        ? existing.url
                        : normalizeInstanceUrl(body.url)
                if (url === null) {
                    return yield* new FleetInvalid({
                        reason: `Invalid Gitea URL: ${String(body.url)}`,
                    })
                }
                if (body.name !== undefined && body.name !== existing.name) {
                    const dup = yield* apps.findByName(body.name)
                    if (dup && dup.id !== existing.id) {
                        return yield* new FleetConflict({
                            reason: `A Gitea account named '${body.name}' already exists`,
                        })
                    }
                }

                // Re-validate only when the thing that authenticates changed. A
                // name-only or pause-only update must not fail because Gitea is
                // briefly unreachable.
                const accessToken =
                    body.accessToken === undefined
                        ? existing.accessToken
                        : body.accessToken.trim()
                if (accessToken === '') {
                    return yield* new FleetInvalid({
                        reason: 'Gitea access token is required',
                    })
                }
                const identityChanged =
                    url !== existing.url ||
                    (body.accessToken !== undefined &&
                        accessToken !== existing.accessToken)
                const username = identityChanged
                    ? (yield* api.validateAccount({ url, accessToken })).login
                    : existing.username

                const updated = yield* apps.updateById(existing.id, {
                    ...(body.name === undefined ? {} : { name: body.name }),
                    ...(body.url === undefined ? {} : { url }),
                    ...(body.accessToken === undefined ? {} : { accessToken }),
                    ...(body.isActive === undefined
                        ? {}
                        : { isActive: body.isActive }),
                    // `null` clears the secret (webhooks then fail closed).
                    ...(body.webhookSecret === undefined
                        ? {}
                        : { webhookSecret: body.webhookSecret }),
                    ...(identityChanged ? { username } : {}),
                })
                if (!updated) {
                    return yield* new FleetInvalid({
                        reason: 'Failed to update Gitea account',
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
                return toGiteaAppDto(updated, {
                    webhookConfigured: updated.webhookSecret !== null,
                    webhookUrl,
                    lastDelivery,
                    lastPreviewUrl,
                })
            })
    }

    @Implement(providersContract.code.gitea.delete)
    delete() {
        return procedure(providersContract.code.gitea.delete)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* GiteaAppsStore
                const id = input.params.id
                return yield* Effect.gen(function* () {
                    const removed = yield* apps.deleteById(id)
                    if (!removed) {
                        return yield* new FleetNotFound({
                            reason: `Gitea account '${id}' not found`,
                        })
                    }
                    return { success: true }
                })
            })
    }
}
