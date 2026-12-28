import { Context, Effect } from 'effect'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'

import { attentionOperationOf } from '../../attention-event'
import { AttentionItemRepository } from '../../repositories/attention-item.repository'

/** The name the outbox reports a stuck inbox consumer under. */
export const ATTENTION_CONSUMER_NAME = 'attention.inbox'

/**
 * The inbox's outbox consumer.
 *
 * ── WHY A NAMED CONSUMER AND NOT A POLLER ──────────────────────────────────
 * Deployment failures and service transitions are already written to the
 * transactional outbox in the transaction that records them. A consumer receives
 * them with the outbox's retry, so the inbox has a row the moment the failure
 * commits, even if nobody opens the screen. The event-log consumer alone would
 * only leave a trace; this one owns a durable row.
 *
 * ── WHY IT IS IDEMPOTENT ───────────────────────────────────────────────────
 * Delivery is at-least-once and has no ordering guarantee across a restart. A
 * repeated failure upserts the same fingerprint with `reopen: false`; a recovery
 * resolves by source identity and answers zero rows the second time. Both are
 * stated by the operation mapper and proved by the consumer spec.
 */
class AttentionInboxConsumerImpl {
    handle(
        event: CoreDomainEventEnvelope
    ): Effect.Effect<void, unknown, AttentionItemRepository | ServiceClients | PlatformSecret> {
        const operation = attentionOperationOf(event)
        if (operation === null) return Effect.void

        return Effect.gen(function* () {
            const repository = yield* AttentionItemRepository
            if (operation.type === 'upsert') {
                yield* repository.upsertShared([operation.row], {
                    reopen: false,
                })
                return
            }
            yield* repository.resolveSource(
                operation.sourceType,
                operation.sourceId,
                new Date(operation.at)
            )
        })
    }
}

export type AttentionInboxConsumerShape = AttentionInboxConsumerImpl

export class AttentionInboxConsumer extends Context.Service<
    AttentionInboxConsumer,
    AttentionInboxConsumerShape
>()('bff/AttentionInboxConsumer') {
    static readonly live = AttentionInboxConsumerImpl
}
