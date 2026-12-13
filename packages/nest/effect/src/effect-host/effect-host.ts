import { Context, Effect, Fiber } from 'effect'

import { EffectRuntime } from '../effect-runtime/effect-runtime'

import type { FactoryProvider } from '@nestjs/common'

/**
 * The one place a process starts Effect work that is not a request.
 *
 * A loop, a reconciler, an event subscriber or a one-shot boot task needs a fiber on the application runtime. Doing that
 * with `@Inject(EffectRuntime)` couples the adapter to a Nest class and scatters "who forked this, and can it be stopped?"
 * across the codebase. `EffectHost` is that capability as a service:
 *
 * - the adapter declares the *work* (`Effect<never, never>`), not the runtime;
 * - the host owns forking and interruption, so shutdown is one call per fiber and no adapter leaks one;
 * - a spec substitutes the host with a fake that records the programs instead of running them.
 *
 * It is deliberately thin: the runtime still exists (something has to own the `ManagedRuntime`), but it is injected in
 * exactly one provider (`effectHostProvider`) instead of at every call site.
 */
export type EffectHostShape = {
    /** Run a program to completion on the app runtime. For a boot task or a Promise caller that already holds an Effect. */
    readonly run: <A, E, R>(effect: Effect.Effect<A, E, R>) => Promise<A>
    /** Run a program to completion, rejecting with the original failure value rather than a fiber wrapper. */
    readonly runUnwrapped: <A, E, R>(
        effect: Effect.Effect<A, E, R>
    ) => Promise<A>
    /**
     * Fork a long-lived program. The returned function interrupts it and resolves when the fiber is done, so a module's
     * `onApplicationShutdown` (or `onModuleDestroy`) can await it.
     */
    readonly fork: <E, R>(
        label: string,
        effect: Effect.Effect<void, E, R>
    ) => () => Promise<void>
    /** The app-wide Effect context, for a boundary that builds a per-call context (oRPC over a websocket, a worker). */
    readonly context: () => Promise<Context.Context<unknown>>
    /**
     * The context of the module that owns a controller: what a request may reach. The oRPC host passes the controller
     * class, so a handler sees exactly what its module declares — the same rule the requirement audit enforces.
     */
    readonly contextFor: (controller: unknown) => Context.Context<unknown>
    /** Fibers currently alive, for the shutdown log and for tests. */
    readonly size: () => number
}

type AnyFiber = ReturnType<EffectRuntime['runFork']>

type PendingFork = {
    readonly label: string
    readonly effect: Effect.Effect<void>
    fiber: AnyFiber | undefined
    stopped: boolean
}

class EffectHostImpl implements EffectHostShape {
    private readonly live = new Map<string, AnyFiber>()
    private readonly pending = new Set<PendingFork>()
    private booted = false

    constructor(private readonly runtime: EffectRuntime) {}

    private stop(entry: PendingFork): Promise<void> {
        entry.stopped = true
        this.pending.delete(entry)
        if (entry.fiber === undefined) return Promise.resolve()
        this.live.delete(entry.label)
        return Effect.runPromise(Fiber.interrupt(entry.fiber)).then(
            () => undefined,
            () => undefined
        )
    }

    /**
     * Start the forks requested while Nest was still constructing providers.
     *
     * A `useFactory` provider that schedules a loop runs before the other modules' providers exist, so the
     * runtime built at that moment is the incomplete one `EffectRuntime.runtimeFor` answers with. The fiber
     * then lived on a throwaway runtime that never had the ports, which is why the loops logged `null is not
     * an object` on their first run. Bootstrap fires once every provider is instantiated, so the fork binds
     * to the real runtime.
     */
    onApplicationBootstrap(): void {
        this.booted = true
        for (const entry of this.pending) {
            if (entry.stopped) continue
            entry.fiber = this.runtime.runFork(entry.effect)
            this.live.set(entry.label, entry.fiber)
        }
        this.pending.clear()
    }

    run<A, E, R>(effect: Effect.Effect<A, E, R>): Promise<A> {
        return this.runtime.runPromise(effect)
    }

    context(): Promise<Context.Context<unknown>> {
        return this.runtime.context()
    }

    contextFor(controller: unknown): Context.Context<unknown> {
        return this.runtime.contextFor(controller)
    }

    runUnwrapped<A, E, R>(effect: Effect.Effect<A, E, R>): Promise<A> {
        return this.runtime.runPromiseUnwrapped(effect)
    }

    fork<E, R>(
        label: string,
        effect: Effect.Effect<void, E, R>
    ): () => Promise<void> {
        const entry: PendingFork = {
            label,
            effect: effect as Effect.Effect<void>,
            fiber: undefined,
            stopped: false,
        }
        if (this.booted) {
            entry.fiber = this.runtime.runFork(entry.effect)
            this.live.set(label, entry.fiber)
        } else {
            this.pending.add(entry)
        }
        return () => this.stop(entry)
    }

    size(): number {
        return this.live.size
    }
}

export class EffectHost extends Context.Service<EffectHost, EffectHostShape>()(
    'effect/Host'
) {
    static readonly live = EffectHostImpl
}

/**
 * The Nest provider tuple a module adds to `providers`.
 *
 * ```ts
 * export class GithubModule extends createModuleContext({
 *   providers: [effectHostProvider(), GithubPreviewLoop],
 *   …
 * })
 * ```
 */
export function effectHostProvider(): FactoryProvider {
    return {
        provide: EffectHost,
        useFactory: (runtime: EffectRuntime) => new EffectHost.live(runtime),
        inject: [EffectRuntime],
    }
}
