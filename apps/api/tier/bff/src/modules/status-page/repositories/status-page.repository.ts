import { Effect } from 'effect'

import { projectInternalContract } from '@deployer/project-contracts'
import { projectInternalToken } from '@deployer/shared/core/authz/project-internal-token'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import {
    type StatusPageProjectReads,
    type StatusPageProjectView,
} from '../status-page.port'

function dateOrNull(value: Date | string | null): Date | null {
    if (value === null) return null
    const parsed = value instanceof Date ? value : new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

/**
 * The published tree, read through project's internal contract.
 *
 * ── WHY THIS CALLS PROJECT INSTEAD OF OPENING ITS TABLES ────────────────────
 * Project owns services, groups and the `statusPage.*` root settings, and its
 * internal procedures answer the exact tenant-scoped tree this anonymous page
 * needs. The BFF mints a signed system-actor claim for the call, maps the answer
 * onto its own view types, and turns any failure into a typed `StorageFailure`
 * so the anonymous controller can classify "the store is unavailable" instead of
 * an unhandled 500.
 */
class StatusPageProjectRepositoryImpl implements StatusPageProjectReads {
    read(slug: string): ReturnType<StatusPageProjectReads['read']> {
        return Effect.gen(function* () {
            const requested = slug.trim()
            if (requested === '' || requested.length > 200) return null

            const token = yield* projectInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const { page } = yield* clients
                .systemActorEffectFor(
                    'project',
                    projectInternalContract,
                    token
                )
                .statusPageResolve({ slug: requested })
            if (page === null) return null
            return {
                rootGroupId: page.rootGroupId,
                settings: {
                    slug: page.settings.slug,
                    title: page.settings.title,
                    message: page.settings.message,
                },
                settingsUpdatedAt: dateOrNull(page.settingsUpdatedAt),
                services: page.services.map((service) => ({
                    id: service.id,
                    name: service.name,
                    active: service.active,
                })),
            } satisfies StatusPageProjectView
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }

    slugTaken(
        slug: string,
        excludeRootId: string
    ): ReturnType<StatusPageProjectReads['slugTaken']> {
        return Effect.gen(function* () {
            const requested = slug.trim()
            if (requested === '' || requested.length > 200) return false

            const token = yield* projectInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const { taken } = yield* clients
                .systemActorEffectFor(
                    'project',
                    projectInternalContract,
                    token
                )
                .statusPageSlugTaken({
                    slug: requested,
                    excludeRootId,
                })
            return taken
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }
}

export class StatusPageProjectRepository {
    static readonly live = StatusPageProjectRepositoryImpl
}
