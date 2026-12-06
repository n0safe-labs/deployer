import { Context } from 'effect'

import type { LocalEventOutboxRepositoryShape } from '@deployer/shared/core/modules/events/outbox/local-event-outbox.repository'

/** The local event outbox the read-model projector reads. */
export class ProjectorOutboxPort extends Context.Service<
    ProjectorOutboxPort,
    Pick<LocalEventOutboxRepositoryShape, 'findByTopic'>
>()('runtime/ProjectorOutboxPort') {}
