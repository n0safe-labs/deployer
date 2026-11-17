import { Context, Effect } from 'effect'

import {
    SupervisorEventBus as PackageEventBus,
    type SupervisorEvent,
    type SupervisorEventBusShape,
} from '@deployer/supervision'

/**
 * The supervisor event bus as the app sees it.
 *
 * ── WHY THERE IS NO OBSERVABLE FACE ─────────────────────────────────────────
 * The facade used to mirror every event into an RxJS `Subject` for "RxJS consumers". The bus
 * already IS the streaming surface (`core.events` / `core.of` / `core.once`, all Streams/Effects),
 * and no consumer read the mirror, so it was a second channel that could disagree with the first.
 * `emit` stays: it is the one entry point supervisors and specs share.
 */
export type SupervisorEventBusFacade = {
    /** The Effect bus the supervisors and the orchestrator run on. */
    readonly core: SupervisorEventBusShape
    readonly emit: (event: SupervisorEvent) => void
}

/** One bus per container: the tag is the facade, built over the package's own bus. */
export class SupervisorEventBus extends Context.Service<
    SupervisorEventBus,
    SupervisorEventBusFacade
>()('shared/SupervisorEventBus') {
    static readonly live = class SupervisorEventBusImpl implements SupervisorEventBusFacade {
        private readonly inner = Effect.runSync(PackageEventBus.live)

        // The inner bus's methods live on its prototype, so they are delegated explicitly rather than
        // copied by a spread: every member must still reach the inner bus.
        readonly core: SupervisorEventBusShape = {
            // Called as a method of `inner`, never extracted: the bus holds its channel in
            // `this`, and an unbound reference loses it.
            emit: (event: SupervisorEvent) => this.inner.emit(event),
            events: this.inner.events,
            of: (filterSpec) => this.inner.of(filterSpec),
            once: (filterSpec) => this.inner.once(filterSpec),
        }

        emit(event: SupervisorEvent): void {
            Effect.runSync(this.core.emit(event))
        }
    }
}
