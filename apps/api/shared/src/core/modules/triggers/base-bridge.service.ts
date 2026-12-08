/**
 * BaseTriggerService — Base class for all typed trigger services.
 *
 * Extends BaseEventService to inherit its event infrastructure:
 *   - Zod schema validation at emission time (via EventContract)
 *   - Stream-based fan-out for subscriptions
 *   - Durable event buffering (via BaseEventService)
 *   - Automatic service registry (via BaseEventService)
 *
 * Each trigger creates an internal contract with a single "emit" event where:
 *   - input = z.object({}) (triggers have no meaningful input)
 *   - output = the trigger payload schema
 *
 * Usage (sub-app service):
 *   ctx.trigger.emit({ pool, drizzle, isMigrated: true });
 *   ctx.trigger.complete();
 *
 * Usage (main app module factory):
 *   const payload = await dbTrigger.waitFor();
 *   dbTrigger.onValue(event => { ... });
 */

import { Duration, Effect, type Fiber, Option, Stream } from 'effect'
import z from 'zod/v4'

import { contractBuilder } from '@deployer/events'
import type { EventContract } from '@deployer/events'

import { BaseEventService } from '../events/base/index'

/**
 * Convenience: extract the output (payload) type from a trigger schema.
 */
export type TriggerPayload<TSchema extends z.ZodType> = z.output<TSchema>

/**
 * Base trigger service — extends BaseEventService.
 *
 * Wraps the event system's emit/subscribe$ for trigger-specific use:
 *   - emit(value)     → internal call to super's 3-arg emit
 *   - onValue()       → subscribe to emissions
 *   - stream          → Stream of emissions
 *   - complete()      → marks completion
 *   - waitFor()       → Promise for the first emission
 */
export class BaseTriggerService<
    TSchema extends z.ZodType,
> extends BaseEventService<{
    emit: EventContract<Record<string, never>, z.output<TSchema>>
}> {
    /**
     * Unique bridge identifier. Set via `static readonly bridgeId` on subclasses
     * (see `bridge.utils.ts`). Falls back to the class name when not set.
     */
    static readonly bridgeId?: string

    /**
     * Static registry keyed by bridge class name. Enables cross-context sharing:
     * even when different DI containers create separate instances, they all
     * read/write the same underlying state via the static key.
     */
    private static sharedStates = new Map<
        string,
        { value: unknown; resolve: ((v: unknown) => void) | null }
    >()

    private _lastValue: z.output<TSchema> | null = null
    private _isCompleted = false

    constructor(protected readonly payloadSchema: TSchema) {
        const contract = contractBuilder()
            .input(z.object({}))
            .output(payloadSchema)
            .build() as EventContract<Record<string, never>, z.output<TSchema>>

        super('trigger', { emit: contract })
    }

    /** Unique bridge identifier. Set via static bridgeId on subclasses. */
    private get bridgeKey(): string {
        return (
            (this.constructor as typeof BaseTriggerService).bridgeId ??
            this.constructor.name
        )
    }

    /** Shared state keyed by bridgeKey. */
    private get sharedState(): {
        value: unknown
        resolve: ((v: unknown) => void) | null
    } {
        const key = this.bridgeKey
        const existing = BaseTriggerService.sharedStates.get(key)
        if (existing !== undefined) return existing
        const state = { value: null, resolve: null }
        BaseTriggerService.sharedStates.set(key, state)
        return state
    }

    /** Whether this trigger has been completed. */
    get isCompleted(): boolean {
        return this._isCompleted
    }

    /** The last emitted value. Null if nothing emitted yet. */
    get lastValue(): z.output<TSchema> | null {
        return this._lastValue
    }

    /**
     * Returns a Promise that resolves on the first emission.
     * If already emitted, returns immediately with the last value.
     * Uses a static shared Promise so it works across DI contexts.
     */
    async waitFor(): Promise<z.output<TSchema>> {
        const st = this.sharedState
        if (st.value !== null) return st.value as z.output<TSchema>
        // Chain onto a resolution that already exists instead of replacing it.
        const pending = st.resolve
        return new Promise<z.output<TSchema>>((resolve) => {
            st.resolve = (v: unknown) => {
                pending?.(v)
                resolve(v as z.output<TSchema>)
            }
        })
    }

    /**
     * Emit a trigger payload. Resolves the shared static Promise and
     * delegates to BaseEventService.emit() for event log/durability.
     *
     * Two call signatures:
     *   - `emit(value)` — convenience
     *   - `emit('emit', {}, value)` — compatible with BaseEventService.emit()
     */
    emit(value: z.output<TSchema>): void
    emit(
        eventName: 'emit',
        input: Record<string, never>,
        output: z.output<TSchema>
    ): void
    emit(first: unknown, second?: unknown, third?: unknown): void {
        const value =
            arguments.length === 1
                ? (first as z.output<TSchema>)
                : (third as z.output<TSchema>)
        this._lastValue = value

        // Resolve the shared static Promise so waiters in other DI contexts resolve.
        const st = this.sharedState
        st.value = value
        st.resolve?.(value)
        st.resolve = null

        if (arguments.length === 1) {
            BaseEventService.prototype.emit.call(this, 'emit', {}, first)
        } else {
            BaseEventService.prototype.emit.call(this, first, second, third)
        }
    }

    /**
     * Complete the trigger.
     */
    complete(): void {
        if (this._isCompleted) return
        this._isCompleted = true
    }

    /**
     * Convenience: waitFor() using shared state with a bounded wait.
     *
     * The wait IS the live event stream: `Effect.timeoutOption` owns the deadline, so an
     * emission wakes the waiter immediately and a timeout interrupts the subscription
     * instead of leaving a `setTimeout` chain behind. Journal replay is excluded — like
     * `waitFor`, this settles on an emission made after the call. The shared snapshot is
     * merged in because it is read when the subscription starts, closing the gap between
     * the check above and the live subscription.
     */
    async waitForOrTimeout(timeoutMs = 120_000): Promise<z.output<TSchema>> {
        const st = this.sharedState
        if (st.value !== null) return st.value as z.output<TSchema>

        const live = this.subscribe$(
            'emit',
            {},
            {
                includePersisted: false,
                replayLimit: 0,
            }
        )
        const snapshot = Stream.fromEffect(
            Effect.sync(() => st.value as z.output<TSchema> | null)
        ).pipe(
            Stream.flatMap((value) =>
                value === null ? Stream.empty : Stream.make(value)
            )
        )

        const timed = await Effect.runPromise(
            Stream.runHead(Stream.merge(live, snapshot)).pipe(
                Effect.timeoutOption(Duration.millis(timeoutMs))
            )
        )
        const head = Option.flatten(timed)
        if (Option.isSome(head)) return head.value

        throw new Error('waitForOrTimeout timed out')
    }

    /**
     * Run a callback for every emission, on a fiber.
     *
     * Was an RxJS `Subscription`; the fiber IS the subscription now, and interrupting it is how a caller
     * stops listening — the same contract, without a second subscription type in the codebase.
     */
    onValue(next: (value: z.output<TSchema>) => void): Fiber.Fiber<void> {
        return Effect.runFork(
            Stream.runForEach(this.subscribe$('emit', {}), (value) =>
                Effect.sync(() => {
                    next(value)
                })
            )
        )
    }

    /** The stream of all emissions. */
    get stream(): Stream.Stream<z.output<TSchema>> {
        return this.subscribe$('emit', {})
    }

    /**
     * Every value emitted before the stream ends.
     *
     * The completion signal is the stream's own end, so this no longer needs a `complete()` callback to
     * resolve: it settles when the producer stops.
     */
    async toArray(): Promise<z.output<TSchema>[]> {
        const chunk = await Effect.runPromise(
            Stream.runCollect(this.subscribe$('emit', {}))
        )
        return [...chunk]
    }
}
