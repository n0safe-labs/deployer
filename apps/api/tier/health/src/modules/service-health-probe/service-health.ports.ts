import { Context, Effect } from 'effect'

/**
 * The event bus as this module needs it, and nothing more.
 *
 * The probe publishes `service.down` / `service.up` through the transactional outbox; the
 * identity service's notification dispatcher is the consumer. The port names only
 * `enqueue`, so the probe runner cannot reach the dispatcher's other operations and
 * cannot become a second notification producer.
 */
export class ServiceHealthEventPort extends Context.Service<
    ServiceHealthEventPort,
    {
        readonly enqueue: (input: {
            readonly topic: string
            readonly payload: Record<string, unknown>
        }) => Effect.Effect<void, unknown>
    }
>()('health/ServiceHealthEventPort') {}
