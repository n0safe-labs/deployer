/**
 * Bitbucket Cloud Apps Controller
 *
 * CRUD for Bitbucket Cloud account configurations stored in the database.
 * A Bitbucket Cloud account is a workspace slug + an app password or access
 * token (no OAuth app manifest — unlike GitHub) plus the optional webhook
 * secret. The credential is validated against
 * `GET /2.0/workspaces/{workspace}` on create and whenever the workspace or
 * credential changes; a name-only or pause-only update never calls out.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    bitbucketCodeProviderContract,
    type BitbucketAppStatus,
} from '@deployer/fleet-contracts/modules/providers/code/bitbucket/contracts'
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
    BitbucketAppsStore,
    normalizeBitbucketWorkspace,
    type BitbucketLastDelivery,
} from '../repositories/bitbucket-apps.repository'
import { BitbucketApi } from '../services/bitbucket-api/bitbucket-api.service'

/** An account stores a credential: changing one is platform-admin work, reading the catalog is operational. */
const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator']
const CODE_ADMIN_ROLES = ['superAdmin', 'admin']

type BitbucketAccountRow = {
    id: string
    name: string
    workspace: string
    username: string | null
    authType: string
    isActive: boolean
    createdAt: Date
    updatedAt: Date
}

/** The one status mapping the list, create and update paths share. */
export function bitbucketAppStatus(input: {
    isActive: boolean
    webhookConfigured: boolean
}): BitbucketAppStatus {
    if (!input.isActive) return 'disabled'
    return input.webhookConfigured ? 'ready' : 'webhook_missing'
}

/** A workspace slug is a single URL segment; slashes, query or whitespace are not a workspace. */
function normalizeWorkspace(value: string): string | null {
    const workspace = normalizeBitbucketWorkspace(value)
    if (workspace === '') return null
    return /^[a-z0-9][a-z0-9_.-]{0,99}$/.test(workspace) ? workspace : null
}

/** The one place the account DTO is built, so list/create/update cannot drift. */
function toBitbucketAppDto(
    row: BitbucketAccountRow,
    status: {
        webhookConfigured: boolean
        webhookUrl: string | null
        lastDelivery: BitbucketLastDelivery | null
        lastPreviewUrl: string | null
    }
) {
    return {
        id: row.id,
        name: row.name,
        workspace: row.workspace,
        username: row.username,
        authType: row.authType as 'app_password' | 'access_token',
        isActive: row.isActive,
        status: bitbucketAppStatus({
            isActive: row.isActive,
            webhookConfigured: status.webhookConfigured,
        }),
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

/** The public webhook address Bitbucket should POST to, or null without a public access point. */
const readWebhookUrl = (accessPoint: PublicAccessPointShape) =>
    accessPoint.getAccessPoint().pipe(
        Effect.map((state) =>
            state.configured && state.publicUrl
                ? `${state.publicUrl.replace(/\/+$/, '')}/webhooks/bitbucket`
                : null
        ),
        Effect.catch(() => Effect.succeed(null))
    )

@Controller()
export class BitbucketAppsController {
    @Implement(bitbucketCodeProviderContract.list)
    list() {
        return procedure(bitbucketCodeProviderContract.list)
            .use(requireAuth())
            .use(accessRequired(Registry.can('read')))
            .use(requirePlatformRole(CODE_READ_ROLES))
            .effect(function* () {
                const apps = yield* BitbucketAppsStore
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
                                yield* apps.findLastPreviewUrl(row.workspace)
                            return toBitbucketAppDto(row, {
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

    @Implement(bitbucketCodeProviderContract.create)
    create() {
        return procedure(bitbucketCodeProviderContract.create)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* BitbucketAppsStore
                const api = yield* BitbucketApi
                const accessPoint = yield* PublicAccessPoint
                const row = yield* Effect.gen(function* () {
                    const workspace = normalizeWorkspace(input.workspace)
                    if (workspace === null) {
                        return yield* new FleetInvalid({
                            reason: `Invalid Bitbucket workspace: ${input.workspace}`,
                        })
                    }

                    // Name and workspace uniqueness (409): one workspace has one credential.
                    const dupName = yield* apps.findByName(input.name)
                    if (dupName) {
                        return yield* new FleetConflict({
                            reason: `A Bitbucket account named '${input.name}' already exists`,
                        })
                    }
                    const dupWorkspace = yield* apps.findByWorkspace(workspace)
                    if (dupWorkspace) {
                        return yield* new FleetConflict({
                            reason: `A Bitbucket account for workspace '${workspace}' already exists`,
                        })
                    }

                    const accessToken = input.accessToken.trim()
                    if (accessToken === '') {
                        return yield* new FleetInvalid({
                            reason: 'Bitbucket access token is required',
                        })
                    }
                    const username =
                        input.username === undefined
                            ? null
                            : input.username.trim()
                    if (input.authType === 'app_password' && !username) {
                        return yield* new FleetInvalid({
                            reason: 'A Bitbucket username is required for an app password',
                        })
                    }

                    const identity = yield* api.validateAccount({
                        workspace,
                        username,
                        authType: input.authType,
                        accessToken,
                    })

                    const created = yield* apps.create({
                        name: input.name,
                        workspace: identity.workspace,
                        username: identity.username,
                        authType: input.authType,
                        accessToken,
                        isActive: input.isActive ?? true,
                        ...(input.webhookSecret === undefined
                            ? {}
                            : { webhookSecret: input.webhookSecret }),
                    })
                    if (!created) {
                        return yield* new FleetInvalid({
                            reason: 'Failed to create Bitbucket account',
                        })
                    }
                    return created
                })
                const webhookUrl = yield* readWebhookUrl(accessPoint)

                return toBitbucketAppDto(row, {
                    webhookConfigured: row.webhookSecret !== null,
                    webhookUrl,
                    lastDelivery: null,
                    lastPreviewUrl: null,
                })
            })
    }

    @Implement(bitbucketCodeProviderContract.update)
    update() {
        return procedure(bitbucketCodeProviderContract.update)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* BitbucketAppsStore
                const api = yield* BitbucketApi
                const accessPoint = yield* PublicAccessPoint
                const body = input.body ?? {}
                const existing = yield* apps.findById(input.params.id)
                if (!existing) {
                    return yield* new FleetNotFound({
                        reason: `Bitbucket account '${input.params.id}' not found`,
                    })
                }

                const workspace =
                    body.workspace === undefined
                        ? existing.workspace
                        : normalizeWorkspace(body.workspace)
                if (workspace === null) {
                    return yield* new FleetInvalid({
                        reason: `Invalid Bitbucket workspace: ${String(body.workspace)}`,
                    })
                }
                if (body.name !== undefined && body.name !== existing.name) {
                    const dup = yield* apps.findByName(body.name)
                    if (dup && dup.id !== existing.id) {
                        return yield* new FleetConflict({
                            reason: `A Bitbucket account named '${body.name}' already exists`,
                        })
                    }
                }
                if (workspace !== existing.workspace) {
                    const dup = yield* apps.findByWorkspace(workspace)
                    if (dup && dup.id !== existing.id) {
                        return yield* new FleetConflict({
                            reason: `A Bitbucket account for workspace '${workspace}' already exists`,
                        })
                    }
                }

                const accessToken =
                    body.accessToken === undefined
                        ? existing.accessToken
                        : body.accessToken.trim()
                if (accessToken === '') {
                    return yield* new FleetInvalid({
                        reason: 'Bitbucket access token is required',
                    })
                }
                const authType = body.authType ?? existing.authType
                const username =
                    body.username === undefined
                        ? existing.username
                        : body.username === null
                          ? null
                          : body.username.trim()
                if (authType === 'app_password' && !username) {
                    return yield* new FleetInvalid({
                        reason: 'A Bitbucket username is required for an app password',
                    })
                }

                // Re-validate only when the thing that authenticates changed. A
                // name-only or pause-only update must not fail because Bitbucket
                // is briefly unreachable.
                const identityChanged =
                    workspace !== existing.workspace ||
                    authType !== existing.authType ||
                    username !== existing.username ||
                    (body.accessToken !== undefined &&
                        accessToken !== existing.accessToken)
                if (identityChanged) {
                    yield* api.validateAccount({
                        workspace,
                        username,
                        authType,
                        accessToken,
                    })
                }

                const updated = yield* apps.updateById(existing.id, {
                    ...(body.name === undefined ? {} : { name: body.name }),
                    ...(body.workspace === undefined ? {} : { workspace }),
                    ...(body.username === undefined ? {} : { username }),
                    ...(body.authType === undefined ? {} : { authType }),
                    ...(body.accessToken === undefined ? {} : { accessToken }),
                    ...(body.isActive === undefined
                        ? {}
                        : { isActive: body.isActive }),
                    // `null` clears the secret (webhooks then fail closed).
                    ...(body.webhookSecret === undefined
                        ? {}
                        : { webhookSecret: body.webhookSecret }),
                })
                if (!updated) {
                    return yield* new FleetInvalid({
                        reason: 'Failed to update Bitbucket account',
                    })
                }

                const [lastDelivery, lastPreviewUrl, webhookUrl] =
                    yield* Effect.all(
                        [
                            apps.findLastDelivery(updated.id),
                            apps.findLastPreviewUrl(updated.workspace),
                            readWebhookUrl(accessPoint),
                        ] as const,
                        { concurrency: 'unbounded' }
                    )
                return toBitbucketAppDto(updated, {
                    webhookConfigured: updated.webhookSecret !== null,
                    webhookUrl,
                    lastDelivery,
                    lastPreviewUrl,
                })
            })
    }

    @Implement(bitbucketCodeProviderContract.delete)
    delete() {
        return procedure(bitbucketCodeProviderContract.delete)
            .use(requireAuth())
            .use(accessRequired(Registry.can('write')))
            .use(requirePlatformRole(CODE_ADMIN_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* BitbucketAppsStore
                const id = input.params.id
                return yield* Effect.gen(function* () {
                    const removed = yield* apps.deleteById(id)
                    if (!removed) {
                        return yield* new FleetNotFound({
                            reason: `Bitbucket account '${id}' not found`,
                        })
                    }
                    return { success: true }
                })
            })
    }
}
