import { Effect } from 'effect'

import {
    optional,
    type Section,
} from '../../shared/screen-read/services/screen-read.service'

/**
 * Read one record per id, tolerating individual failures.
 *
 * ── WHY PER-ID READS AND NOT ONE LIST ───────────────────────────────────────
 * The services and projects lists cannot be filtered by a set of ids, so naming a page of releases
 * from a list would silently miss every row outside its window. A read per distinct id is exact,
 * and a page names at most a page's worth of services.
 *
 * `complete` is false when ANY read failed, which the caller reports as "not checked". A record
 * that simply does not exist (the read answered `null`) is not a failure: its name stays unknown.
 */
export function resolveEach<A, E, R>(
    ids: readonly string[],
    read: (id: string) => Effect.Effect<A, E, R>
) {
    return Effect.gen(function* () {
        const unique = [...new Set(ids)]
        const sections: Section[] = []
        const found = yield* Effect.all(
            unique.map((id) => optional(sections, id, read(id))),
            { concurrency: 8 }
        )
        const records = new Map<string, NonNullable<A>>()
        unique.forEach((id, index) => {
            const record = found[index]
            if (record !== null && record !== undefined) records.set(id, record)
        })
        return {
            records,
            complete: sections.every((section) => section.ok),
        }
    })
}
