import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { eventSyncContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Mesh } from '../../core/access/fleet.resources'

import { EventStreams } from './services/event-streams.service'

/**
 * The core event streams this node serves: the registry and a subscription per definition.
 *
 * Everything comes from `CoreEventSyncService`'s registry — a stream that has no stored
 * definition is a 404, and one whose namespace registered no adapter fails on the stream's
 * error channel instead of inventing events.
 */
@Controller()
export class EventsController {
    @Implement(eventSyncContract.listStreams)
    listStreams() {
        return procedure(eventSyncContract.listStreams)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const streams = yield* EventStreams
                return yield* streams.list(input.query)
            })
    }

    @Implement(eventSyncContract.findStreamById)
    findStreamById() {
        return procedure(eventSyncContract.findStreamById)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const streams = yield* EventStreams
                return yield* streams.findById(input.params.id)
            })
    }

    @Implement(eventSyncContract.streamSync)
    streamSync() {
        return procedure(eventSyncContract.streamSync)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const streams = yield* EventStreams
                return yield* streams.stream({
                    id: input.params.id,
                    replay: input.query.replay,
                    replayLimit: input.query.replayLimit,
                })
            })
    }
}
