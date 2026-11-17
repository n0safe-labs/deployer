import { Context, Effect, Layer } from 'effect'

import { EnvironmentInvalid } from './errors'

import type { z } from 'zod'

/** Where raw values come from: `process.env`, or a config loader that has already merged `.env` files. */
export type EnvironmentSource = {
    /** Reads one variable; `undefined` when unset. */
    readonly read: (key: string) => unknown
    /** Every variable, when the source can enumerate them. */
    readonly all?: () => Record<string, unknown>
}

export const processEnvironment: EnvironmentSource = {
    read: (key) => process.env[key],
    all: () => ({ ...process.env }),
}

/**
 * A validated environment. The schema belongs to the app (which variables exist, their defaults,
 * which are required); only the mechanism lives here, so two apps use the same code with their own
 * contract and never inherit each other's variables.
 */
export type EnvironmentShape<T extends Record<string, unknown>> = {
    /** Reads a value, typed by the schema the app supplied. */
    readonly get: <K extends keyof T>(key: K) => T[K]
    /** The whole validated record. */
    readonly values: Readonly<T>
    /** The same environment under another contract, validated independently. */
    readonly use: <U extends Record<string, unknown>>(
        schema: z.ZodType<U>
    ) => Effect.Effect<EnvironmentShape<U>, EnvironmentInvalid>
    readonly isDevelopment: () => boolean
    readonly isProduction: () => boolean
    readonly isTest: () => boolean
}

/** The keys the schema declares, when it is an object schema; the whole source otherwise. */
const rawFor = (
    schema: z.ZodType,
    source: EnvironmentSource
): Record<string, unknown> => {
    const shape = (schema as unknown as { shape?: Record<string, unknown> })
        .shape
    if (shape !== undefined) {
        return Object.fromEntries(
            Object.keys(shape).map((key) => [key, source.read(key)])
        )
    }
    return source.all?.() ?? {}
}

/** Validates the environment through `schema`; fails with `EnvironmentInvalid` naming every bad variable. */
export class Environment extends Context.Service<
    Environment,
    EnvironmentShape<Record<string, unknown>>
>()('environment/Environment') {
    static validate = <T extends Record<string, unknown>>(
        schema: z.ZodType<T>,
        source: EnvironmentSource = processEnvironment
    ): Effect.Effect<EnvironmentShape<T>, EnvironmentInvalid> =>
        Effect.suspend(() => {
            const parsed = schema.safeParse(rawFor(schema, source))
            if (parsed.success)
                return Effect.succeed(new EnvironmentImpl(parsed.data, source))
            return Effect.fail(
                new EnvironmentInvalid({
                    issues: parsed.error.issues.map((issue) => ({
                        variable:
                            issue.path.map(String).join('.') || '(environment)',
                        message: issue.message,
                    })),
                })
            )
        })

    /**
     * Like `validate`, but an invalid environment degrades to the raw values with a warning
     * instead of failing: for a CLI or a test that only needs a couple of variables. Apps that must not
     * boot misconfigured use `validate`.
     */
    static lenient = <T extends Record<string, unknown>>(
        schema: z.ZodType<T>,
        source: EnvironmentSource = processEnvironment
    ): Effect.Effect<EnvironmentShape<T>> =>
        Environment.validate(schema, source).pipe(
            Effect.catchTag('EnvironmentInvalid', (invalid) =>
                Effect.logWarning(
                    `Environment validation failed, using the raw values: ${invalid.publicMessage()}`
                ).pipe(
                    Effect.as(
                        new EnvironmentImpl((source.all?.() ?? {}) as T, source)
                    )
                )
            )
        )

    /**
     * The app's environment as a service, for Effect code.
     *
     * ── WHY THIS IS A FACTORY AND NOT A `defineEffectLayer` VALUE ───────────────
     * The schema IS the app's declaration: `Environment.layer(setupEnvSchema, source)` and
     * `Environment.layer(apiEnvSchema)` are different services with the same tag. A single exported
     * definition would have to pick one schema (or invent a config tag for it), so the factory returns
     * the `Layer` and the host registers the result — the same shape a definition carries.
     */
    static layer = <T extends Record<string, unknown>>(
        schema: z.ZodType<T>,
        source?: EnvironmentSource
    ) =>
        Layer.effect(
            Environment,
            Environment.validate(schema, source) as Effect.Effect<
                EnvironmentShape<Record<string, unknown>>,
                EnvironmentInvalid
            >
        )
}

class EnvironmentImpl<
    T extends Record<string, unknown>,
> implements EnvironmentShape<T> {
    constructor(
        private readonly data: T,
        private readonly source: EnvironmentSource
    ) {}

    get<K extends keyof T>(key: K): T[K] {
        return this.data[key]
    }

    get values(): Readonly<T> {
        return this.data
    }

    use<U extends Record<string, unknown>>(
        schema: z.ZodType<U>
    ): Effect.Effect<EnvironmentShape<U>, EnvironmentInvalid> {
        return Environment.validate(schema, this.source)
    }

    isDevelopment(): boolean {
        return this.source.read('NODE_ENV') === 'development'
    }

    isProduction(): boolean {
        return this.source.read('NODE_ENV') === 'production'
    }

    isTest(): boolean {
        return this.source.read('NODE_ENV') === 'test'
    }
}
