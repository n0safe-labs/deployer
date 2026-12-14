import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    builderUnavailable,
    type BuilderUnavailable,
} from '../builder-unavailable.error'

import type { BuilderStrategy } from '../base/builder-strategy.interface'

/**
 * Multi-provider token for builder strategies.
 *
 * Mirrors `CodeProvider` / `DNS_PROVIDERS`: an array bound under one token so the
 * registry never names a concrete strategy.
 */
export const BUILDER_STRATEGIES = Symbol('BUILDER_STRATEGIES')

/**
 * BuilderRegistry — the single public entry point for builder dispatch.
 *
 * ── THE CONTRACT ───────────────────────────────────────────────────────────
 * Callers ask for a builder kind and get either a strategy or a precise error. There
 * is no `if (builder === …)` anywhere outside a strategy itself, so adding nixpacks
 * (or a future "remote builder") means adding ONE strategy and ONE array entry in the
 * module.
 *
 * ── WHY `supportedBuilders()` EXISTS ──────────────────────────────────────
 * The catalog the web renders must come from HERE, not from a hand-written list.
 * That is the structural fix for the class of bug where the UI offered three builders
 * that always threw: a strategy that is registered but not `isAvailable()` is reported
 * as unavailable WITH its reason, so the option either disappears or is disabled
 * truthfully instead of failing at deploy time.
 */
export type BuilderRegistryShape = ServiceLifecycleShape & {
    /** Every registered builder, with availability, for the catalog / preflight. */
    readonly supportedBuilders: () => Effect.Effect<
        { builderType: string; available: boolean; reason: string | null }[]
    >
    /**
     * Resolve a strategy, or fail with the reason it cannot be used.
     *
     * Distinguishes the two failure modes deliberately: "no such builder" (a caller
     * bug or a stale client) from "the builder exists but its toolchain is missing"
     * (an environment problem the operator can fix).
     *
     * `allowUnavailable` exists for ONE caller: a build that supplied custom
     * commands does not need the builder's toolchain (it compiles a generated
     * Dockerfile), so refusing it would break a working capability. It is not a
     * general escape hatch — the catalog still reports the builder as unavailable.
     */
    readonly resolve: (
        builderType: string,
        options?: { readonly allowUnavailable?: boolean }
    ) => Effect.Effect<BuilderStrategy, RuntimeInvalid | BuilderUnavailable>
    /** True when a builder is both registered AND runnable. */
    readonly isSupported: (builderType: string) => Effect.Effect<boolean>
    readonly onModuleInit: () => Effect.Effect<void>
}

/**
 * The registry over its strategies; a later strategy of the same type wins, and `onModuleInit` says so.
 *
 * The map is the registry's own state, so it is a `private` field built from the constructor's array:
 * the module wires it with `new BuilderRegistry.live(strategies)` and a spec passes its own.
 */
export class BuilderRegistryImpl implements BuilderRegistryShape {
    private readonly byType = new Map<string, BuilderStrategy>()
    private readonly duplicates: string[] = []

    constructor(strategies: readonly BuilderStrategy[] = []) {
        for (const strategy of strategies) {
            const key = strategy.builderType.toLowerCase()
            if (this.byType.has(key)) this.duplicates.push(key)
            this.byType.set(key, strategy)
        }
    }

    supportedBuilders(): ReturnType<BuilderRegistryShape['supportedBuilders']> {
        return Effect.sync(() =>
            [...this.byType.values()].map((strategy) => ({
                builderType: strategy.builderType,
                available: strategy.isAvailable(),
                reason: strategy.isAvailable()
                    ? null
                    : strategy.unavailableReason(),
            }))
        )
    }

    resolve(
        builderType: string,
        options?: { readonly allowUnavailable?: boolean }
    ): ReturnType<BuilderRegistryShape['resolve']> {
        return Effect.gen({ self: this }, function* () {
            const strategy = this.byType.get(builderType.toLowerCase())
            if (!strategy) {
                return yield* new RuntimeInvalid({
                    reason: `Unsupported builder '${builderType}'. Supported: ${[...this.byType.keys()].join(', ')}`,
                })
            }
            if (!strategy.isAvailable()) {
                if (options?.allowUnavailable === true) {
                    yield* Effect.logWarning(
                        `Builder '${builderType}' is unavailable (${strategy.unavailableReason()}); continuing because the caller supplied custom build/run commands`
                    )
                    return strategy
                }
                // Typed `builder_unavailable`: the builder is known, its tool is
                // not on this node. Callers (and the attempt ledger) switch on
                // `code`, and no image/digest is ever synthesised for it.
                return yield* builderUnavailable({
                    builderType: strategy.builderType,
                    tool: strategy.toolName?.() ?? null,
                    installHint: strategy.installHint?.() ?? null,
                    reason: `Builder '${builderType}' is registered but unavailable: ${strategy.unavailableReason()}`,
                })
            }
            return strategy
        })
    }

    isSupported(
        builderType: string
    ): ReturnType<BuilderRegistryShape['isSupported']> {
        return Effect.sync(
            () =>
                this.byType.get(builderType.toLowerCase())?.isAvailable() ===
                true
        )
    }

    onModuleInit(): ReturnType<BuilderRegistryShape['onModuleInit']> {
        return Effect.gen({ self: this }, function* () {
            for (const key of this.duplicates) {
                yield* Effect.logWarning(
                    `Builder '${key}' registered twice; the later one wins`
                )
            }
            const builders = yield* this.supportedBuilders()
            const available = builders
                .filter((builder) => builder.available)
                .map((builder) => builder.builderType)
            yield* Effect.logInfo(
                `Builder registry: ${String(available.length)}/${String(this.byType.size)} available — ${available.join(', ')}`
            )
        })
    }
}

export class BuilderRegistry extends Context.Service<
    BuilderRegistry,
    BuilderRegistryShape
>()('runtime/BuilderRegistry') {
    static readonly live = BuilderRegistryImpl
}
