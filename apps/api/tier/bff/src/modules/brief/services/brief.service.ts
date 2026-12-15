import { Context, Effect } from 'effect'

import type {
    Brief,
    BriefAck,
    BriefSection,
    BriefSectionKey,
    BriefWindow,
} from '@deployer/bff-contracts/modules/brief'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import {
    BRIEF_ITEM_CAP,
    computeEmpty,
    failedSection,
    firstVisitSections,
    mergeFaultDeltas,
    okSection,
    toConfigDelta,
    toDeploymentDelta,
    toMemberDelta,
    toServiceDelta,
    type ActivityDeltaRecord,
} from '../brief.model'
import {
    BriefRepository,
    type BriefRepositoryShape,
} from '../repositories/brief.repository'

/**
 * The brief reads the five sections in parallel; each fails alone.
 * `IdentityReadsPort` is the port the identity read behind
 * `ScreenReadService.listUsers` requires (the activity module relies on the
 * same global provision).
 */
export type BriefServiceReads =
    BriefRepository | ScreenReadService | IdentityReadsPort | DatabasePort

export type BriefServiceShape = {
    readonly get: (
        userId: string
    ) => Effect.Effect<Brief, unknown, BriefServiceReads>
    readonly ack: (
        userId: string
    ) => Effect.Effect<BriefAck, unknown, BriefServiceReads>
}

/** User pages read for actor names: the identity service caps a page at 100. */
const USER_WINDOW = 100

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * One section, or its named failure.
 *
 * A source that could not be read is folded into `ok: false` with the
 * server's reason — never into an empty section — so one dead table cannot
 * blank the whole brief, and "nothing changed" is only ever claimed on
 * full evidence (`computeEmpty`).
 */
function sectionOrFailed(
    key: BriefSectionKey,
    effect: Effect.Effect<BriefSection, unknown, BriefServiceReads>
) {
    return effect.pipe(
        Effect.catch((error) =>
            Effect.as(
                Effect.logWarning(
                    `Brief section "${key}" not read: ${reasonOf(error)}`
                ),
                failedSection(key, reasonOf(error))
            )
        )
    )
}

class BriefServiceImpl implements BriefServiceShape {
    get(userId: string): ReturnType<BriefServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* BriefRepository
            const mark = yield* repository.findMark(userId)
            const generatedAt = new Date().toISOString()
            if (mark === null) {
                return {
                    window: null,
                    firstVisit: true,
                    sections: firstVisitSections(),
                    empty: false,
                    generatedAt,
                } satisfies Brief
            }
            const window: BriefWindow = {
                from: mark.lastSeenAt,
                to: generatedAt,
            }
            const sections = yield* Effect.all(
                [
                    sectionOrFailed(
                        'deployments',
                        this.deploymentsSection(window)
                    ),
                    sectionOrFailed(
                        'services',
                        this.activitySection(window, 'services', [
                            'service_created',
                            'service_deleted',
                        ])
                    ),
                    sectionOrFailed('faults', this.faultsSection(window)),
                    sectionOrFailed(
                        'config',
                        this.activitySection(window, 'config', [
                            'config_applied',
                        ])
                    ),
                    sectionOrFailed('members', this.membersSection(window)),
                ],
                { concurrency: 'unbounded' }
            )
            return {
                window,
                firstVisit: false,
                sections: [...sections],
                empty: computeEmpty(sections),
                generatedAt,
            } satisfies Brief
        })
    }

    ack(userId: string): ReturnType<BriefServiceShape['ack']> {
        return Effect.gen(function* () {
            const repository = yield* BriefRepository
            // The server's clock, at ack time. The procedure takes no client
            // time, so the mark can neither be rewound nor fast-forwarded.
            const record = yield* repository.upsertMark(userId, new Date())
            return { seenAt: record.lastSeenAt }
        })
    }

    private deploymentsSection(window: BriefWindow) {
        return Effect.gen(function* () {
            const repository: BriefRepositoryShape = yield* BriefRepository
            const page = yield* repository.listDeployments(
                window,
                BRIEF_ITEM_CAP
            )
            return okSection(
                'deployments',
                page.items.map(toDeploymentDelta),
                page.total
            )
        })
    }

    private activitySection(
        window: BriefWindow,
        key: 'services' | 'config',
        kinds: readonly string[]
    ) {
        return Effect.gen(function* () {
            const repository: BriefRepositoryShape = yield* BriefRepository
            const page = yield* repository.listActivity({
                kinds,
                window,
                limit: BRIEF_ITEM_CAP,
            })
            const toDelta = key === 'services' ? toServiceDelta : toConfigDelta
            return okSection(key, page.items.map(toDelta), page.total)
        })
    }

    private faultsSection(window: BriefWindow) {
        return Effect.gen(function* () {
            const repository: BriefRepositoryShape = yield* BriefRepository
            const faults = yield* repository.listFaults(window, BRIEF_ITEM_CAP)
            return okSection(
                'faults',
                mergeFaultDeltas(
                    faults.newItems,
                    faults.resolvedItems,
                    window,
                    BRIEF_ITEM_CAP
                ),
                faults.newTotal + faults.resolvedTotal
            )
        })
    }

    private membersSection(window: BriefWindow) {
        return Effect.gen({ self: this }, function* () {
            const repository: BriefRepositoryShape = yield* BriefRepository
            const page = yield* repository.listActivity({
                kinds: ['member_added'],
                window,
                limit: BRIEF_ITEM_CAP,
            })
            const names = yield* this.actorNames(
                page.items.map((row) => row.actorId)
            )
            return okSection(
                'members',
                page.items.map((row: ActivityDeltaRecord) =>
                    toMemberDelta(row, names.get(row.actorId ?? '') ?? null)
                ),
                page.total
            )
        })
    }

    /**
     * Display names for a page of actor ids; unresolved ids stay absent.
     * Best-effort enrichment (the activity service's precedent): a failed
     * identity read degrades the member title to "A member was added",
     * never the section itself.
     */
    private actorNames(actorIds: readonly (string | null)[]) {
        return Effect.gen(function* () {
            const ids = [
                ...new Set(
                    actorIds.filter(
                        (id): id is string => id !== null && id !== ''
                    )
                ),
            ].slice(0, USER_WINDOW)
            if (ids.length === 0) return new Map<string, string>()
            const reads = yield* ScreenReadService
            const users = yield* reads
                .listUsers({
                    limit: USER_WINDOW,
                    offset: 0,
                    filter: { id: { operator: 'in' as const, value: ids } },
                })
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (users === null) return new Map<string, string>()
            return new Map(users.data.map((user) => [user.id, user.name]))
        })
    }
}

export class BriefService extends Context.Service<
    BriefService,
    BriefServiceShape
>()('bff/BriefService') {
    static readonly live = BriefServiceImpl
}
