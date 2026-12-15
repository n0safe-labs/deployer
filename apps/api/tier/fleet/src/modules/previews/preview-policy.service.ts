/**
 * F05 — canonical preview policy resolver for fleet.
 *
 * Walks the group lineage above a service, applies the stored `group_settings`
 * rows with the same precedence the runtime resolver uses (enforced wins over
 * all; nearest/deepest group wins; a `preview`-scoped row beats an unscoped one
 * at the same group), and resolves the canonical `previews.*` policy.
 */
import { eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    resolvePreviewPolicy,
    type PreviewPolicy,
} from '@deployer/runtime-contracts'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { groupSettings, groups } from '@deployer/schema/global/project/group'

import { FleetDb } from '@/core/database/fleet-db'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

export type PreviewPolicyGroupRow = {
    readonly key: string
    readonly value: unknown
    readonly enforced: boolean
    readonly envKind: string | null
    readonly groupId: string
}

export type PreviewPolicyResolution = {
    readonly policy: PreviewPolicy
    readonly groupRows: ReadonlyArray<PreviewPolicyGroupRow>
    readonly rawGroupSettings: Record<string, unknown>
}

export type PreviewPolicyResolverShape = {
    readonly forService: (
        serviceId: string
    ) => Effect.Effect<
        PreviewPolicyResolution | null,
        unknown,
        FleetDb | DatabasePort
    >
}

class PreviewPolicyResolverImpl implements PreviewPolicyResolverShape {
    forService(
        serviceId: string
    ): Effect.Effect<
        PreviewPolicyResolution | null,
        unknown,
        FleetDb | DatabasePort
    > {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [service] = await db
                    .select({
                        projectId: services.projectId,
                        groupId: services.groupId,
                        projectSettings: projects.settings,
                    })
                    .from(services)
                    .innerJoin(projects, eq(projects.id, services.projectId))
                    .where(eq(services.id, serviceId))
                    .limit(1)
                if (!service) return null

                const lineage: string[] = []
                let groupId: string | null = service.groupId ?? null
                const seen = new Set<string>()
                while (
                    groupId !== null &&
                    !seen.has(groupId) &&
                    lineage.length < 32
                ) {
                    seen.add(groupId)
                    const [group] = await db
                        .select({ id: groups.id, parentId: groups.parentId })
                        .from(groups)
                        .where(eq(groups.id, groupId))
                        .limit(1)
                    if (!group) break
                    lineage.unshift(group.id)
                    groupId = group.parentId
                }

                const rows =
                    lineage.length === 0
                        ? []
                        : await db
                              .select({
                                  key: groupSettings.key,
                                  value: groupSettings.value,
                                  enforced: groupSettings.enforced,
                                  envKind: groupSettings.envKind,
                                  groupId: groupSettings.groupId,
                              })
                              .from(groupSettings)
                              .where(inArray(groupSettings.groupId, lineage))

                const previewRows = rows.filter((row) =>
                    row.key.startsWith('previews.')
                )
                const depthOf = new Map(
                    lineage.map((id, depth) => [id, depth] as const)
                )
                const raw: Record<string, unknown> = {}
                for (const key of new Set(
                    previewRows.map((entry) => entry.key)
                )) {
                    const all = previewRows.filter((entry) => entry.key === key)
                    const enforced = all.filter((entry) => entry.enforced)
                    const pool = enforced.length > 0 ? enforced : all
                    const maxDepth = Math.max(
                        ...pool.map((entry) => depthOf.get(entry.groupId) ?? 0)
                    )
                    const deepest = pool.filter(
                        (entry) =>
                            (depthOf.get(entry.groupId) ?? 0) === maxDepth
                    )
                    const chosen =
                        deepest.find((entry) => entry.envKind === 'preview') ??
                        deepest.find((entry) => entry.envKind === null) ??
                        deepest[0]
                    if (chosen !== undefined) raw[key] = chosen.value
                }

                const policy = resolvePreviewPolicy({
                    groupSettings: raw,
                    legacyProjectSettings: service.projectSettings,
                })
                return {
                    policy,
                    groupRows: rows,
                    rawGroupSettings: raw,
                } satisfies PreviewPolicyResolution
            })
        })
    }
}

export class PreviewPolicyResolver extends Context.Service<
    PreviewPolicyResolver,
    PreviewPolicyResolverShape
>()('fleet/PreviewPolicyResolver') {
    static readonly live: PreviewPolicyResolverShape =
        new PreviewPolicyResolverImpl()
}
