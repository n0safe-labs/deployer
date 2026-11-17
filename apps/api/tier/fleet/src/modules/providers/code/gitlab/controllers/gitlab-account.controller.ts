/**
 * GitLab Apps Controller
 *
 * CRUD for GitLab account configurations stored in the database.
 * A GitLab account is an instance URL + a personal/project access token
 * (no OAuth app manifest — unlike GitHub). Managed through the web UI.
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
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Registry } from '@/core/access/fleet.resources'
import { FleetConflict, FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import { GitlabAppsStore } from '../repositories/gitlab-apps.repository'

/** GitLab instance URL must be an http(s) URL. */
const URL_SCHEMA = z.string().url()

/** An account stores an access token: changing one is platform-admin work, reading the catalog is operational. */
const CODE_READ_ROLES = ['superAdmin', 'admin', 'operator']
const CODE_ADMIN_ROLES = ['superAdmin', 'admin']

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
                const rows = yield* apps.list()

                return {
                    apps: rows.map((r) => ({
                        id: r.id,
                        name: r.name,
                        url: r.url,
                        isActive: r.isActive,
                        createdAt: r.createdAt.toISOString(),
                        updatedAt: r.updatedAt.toISOString(),
                    })),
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
                    })
                    if (!created) {
                        return yield* new FleetInvalid({
                            reason: 'Failed to create GitLab account',
                        })
                    }
                    return created
                })

                return {
                    id: row.id,
                    name: row.name,
                    url: row.url,
                    isActive: row.isActive,
                    createdAt: row.createdAt.toISOString(),
                    updatedAt: row.updatedAt.toISOString(),
                }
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
