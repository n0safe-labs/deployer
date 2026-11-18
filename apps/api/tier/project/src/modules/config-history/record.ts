import { Effect } from 'effect'

import type {
    ConfigResourceType,
} from './repositories/config-history.repository'
import { ConfigHistoryService } from './services/config-history.service'

/**
 * Append a dashboard config revision (PROJ-029), AFTER the write so the
 * snapshot is the state that was actually persisted. A no-op write records
 * nothing (`ConfigHistoryService.record` compares hashes).
 *
 * Failure fails the request on purpose: a config write that cannot be ledgered
 * is an audit gap this surface refuses to hide.
 */
export function recordConfigRevision(
    resourceType: ConfigResourceType,
    resourceId: string,
    actorId: string
) {
    return Effect.gen(function* () {
        const history = yield* ConfigHistoryService
        return yield* history.record({ resourceType, resourceId, actorId })
    })
}
