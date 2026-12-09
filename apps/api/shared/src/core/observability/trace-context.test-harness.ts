/**
 * The context manager and W3C propagator the specs need, for tests only.
 *
 * `@opentelemetry/api` ships neither: until an SDK registers them,
 * `context.with` and `propagation.*` are no-ops, so a spec that only imports
 * the API cannot create an active parent span. This harness installs the same
 * two pieces `sdk-node` installs at `start()`, built from the API alone, and
 * removes them afterwards. It is test support, never imported by production
 * code.
 */

import { AsyncLocalStorage } from 'node:async_hooks'

import {
    ROOT_CONTEXT,
    TraceFlags,
    context,
    isSpanContextValid,
    propagation,
    trace,
    type Context,
    type ContextManager,
    type TextMapGetter,
    type TextMapPropagator,
    type TextMapSetter,
} from '@opentelemetry/api'

type Carrier = Record<string, string | string[] | undefined>

const TRACEPARENT =
    /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(?:-.*)?$/

/** The subset of the W3C trace-context propagator the specs exercise. */
const w3cTraceContext: TextMapPropagator<Carrier> = {
    inject(
        ctx: Context,
        carrier: Carrier,
        setter: TextMapSetter<Carrier>
    ): void {
        const spanContext = trace.getSpanContext(ctx)
        if (spanContext === undefined || !isSpanContextValid(spanContext)) {
            return
        }
        const flags = (spanContext.traceFlags & 1).toString(16).padStart(2, '0')
        setter.set(
            carrier,
            'traceparent',
            `00-${spanContext.traceId}-${spanContext.spanId}-${flags}`
        )
        const tracestate = spanContext.traceState?.serialize()
        if (tracestate !== undefined && tracestate !== '') {
            setter.set(carrier, 'tracestate', tracestate)
        }
    },

    extract(
        ctx: Context,
        carrier: Carrier,
        getter: TextMapGetter<Carrier>
    ): Context {
        const header = getter.get(carrier, 'traceparent')
        const raw = Array.isArray(header) ? header[0] : header
        const match =
            raw === undefined
                ? null
                : TRACEPARENT.exec(raw.trim().toLowerCase())
        if (match === null) return ctx
        const [, version, traceId, spanId, flags] = match
        if (
            version === 'ff' ||
            traceId === undefined ||
            spanId === undefined ||
            flags === undefined
        ) {
            return ctx
        }
        const spanContext = {
            traceId,
            spanId,
            traceFlags:
                (Number.parseInt(flags, 16) & 1) === 1
                    ? TraceFlags.SAMPLED
                    : TraceFlags.NONE,
            isRemote: true,
        }
        if (!isSpanContextValid(spanContext)) return ctx
        return trace.setSpan(ctx, trace.wrapSpanContext(spanContext))
    },

    fields(): string[] {
        return ['traceparent', 'tracestate']
    },
}

/** `AsyncLocalStorageContextManager`'s behaviour, without the SDK package. */
class AsyncLocalStorageContextManager implements ContextManager {
    private readonly storage = new AsyncLocalStorage<Context>()

    active(): Context {
        return this.storage.getStore() ?? ROOT_CONTEXT
    }

    with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(
        ctx: Context,
        fn: F,
        thisArg?: ThisParameterType<F>,
        ...args: A
    ): ReturnType<F> {
        return this.storage.run(ctx, () => Reflect.apply(fn, thisArg, args))
    }

    bind<T>(_ctx: Context, target: T): T {
        return target
    }

    enable(): this {
        return this
    }

    disable(): this {
        return this
    }
}

/** Install a context manager and W3C propagator for the calling spec file. */
export function installTestTraceContext(): void {
    context.disable()
    context.setGlobalContextManager(new AsyncLocalStorageContextManager())
    propagation.disable()
    propagation.setGlobalPropagator(w3cTraceContext)
}

/** Remove both globals again so a spec file leaves no trace behind. */
export function resetTestTraceContext(): void {
    context.disable()
    propagation.disable()
}
