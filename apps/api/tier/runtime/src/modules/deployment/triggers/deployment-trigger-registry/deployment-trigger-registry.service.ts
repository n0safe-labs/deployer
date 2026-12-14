import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import type {
    DeploymentTriggerEvent,
    DeploymentTriggerSource,
} from '../base/deployment-trigger-source.interface'
import type { TriggerServiceLinkPort } from '../deployment-trigger.ports'

/** What the sources read while they run. */
export type TriggerSourceServices = TriggerServiceLinkPort

/** One deployment the registry can queue — a source answers a list of these. */
type TriggerInput = NonNullable<
    Effect.Success<ReturnType<DeploymentTriggerSource['toTriggerInput']>>
>[number]

/**
 * The single public entry point for trigger dispatch.
 *
 * Ask it "which source owns this event?" and it answers with a source (or nothing), then
 * "what inputs does it produce?". Every origin — API, GitHub push, GitHub PR, a deploy hook,
 * a schedule — is a `DeploymentTriggerSource`, so a new one is a file plus an entry in the
 * module's list.
 *
 * ── WHY `toTriggerInput()` ANSWERS NULL INSTEAD OF FAILING ────────────────
 * "No source matched" is a NORMAL outcome for a webhook endpoint, which receives every
 * event type the provider sends (issues, stars, releases…). Failing would make a normal
 * delivery look like an error. `requireInput()` is the stricter form for callers that
 * genuinely expected a match.
 */
export type DeploymentTriggerRegistryShape = ServiceLifecycleShape & {
    /** Every registered source with its state, for the catalog / diagnostics. */
    readonly supportedSources: () => {
        sourceId: string
        enabled: boolean
        reason: string | null
    }[]
    /** The first ENABLED source that claims this event, or null. */
    readonly resolve: (
        event: DeploymentTriggerEvent
    ) => DeploymentTriggerSource<TriggerSourceServices> | null
    /**
     * Resolve and translate in one step. `null` when no source matched (a normal webhook delivery); `inputs` is
     * empty when the matched source declined (a well-formed event that is not deployable, e.g. a push to a
     * branch no service tracks). One event may deploy several services, so this is a list.
     */
    readonly toTriggerInput: (
        event: DeploymentTriggerEvent
    ) => Effect.Effect<
        { sourceId: string; inputs: readonly TriggerInput[] } | null,
        unknown,
        TriggerSourceServices
    >
    /** Strict form: fails with `RuntimeInvalid` when nothing matched. Answers the first input. */
    readonly requireInput: (
        event: DeploymentTriggerEvent
    ) => Effect.Effect<TriggerInput, unknown, TriggerSourceServices>
}

/**
 * Builds the registry over its sources. A source registered twice under one id is replaced in place (the later
 * one wins) so dispatch order stays deterministic; the replacement is reported when the registry starts.
 *
 * The source list is constructor state: the module builds the array once at boot, and a spec passes its own.
 */
export class DeploymentTriggerRegistryImpl implements DeploymentTriggerRegistryShape {
    /** Registration order, preserved so dispatch is deterministic. */
    private readonly ordered: DeploymentTriggerSource<TriggerSourceServices>[] =
        []
    private readonly duplicates: string[] = []

    constructor(
        sources: readonly DeploymentTriggerSource<TriggerSourceServices>[]
    ) {
        const byId = new Map<
            string,
            DeploymentTriggerSource<TriggerSourceServices>
        >()
        for (const source of sources) {
            const key = source.sourceId.toLowerCase()
            const existing = byId.get(key)
            if (existing) {
                this.duplicates.push(
                    `Trigger source '${key}' registered twice (${existing.constructor.name} → ${source.constructor.name}); the later one wins`
                )
                // Replace in place so `ordered` cannot hold two instances with one key.
                const index = this.ordered.indexOf(existing)
                if (index >= 0) this.ordered[index] = source
            } else {
                this.ordered.push(source)
            }
            byId.set(key, source)
        }
    }

    onModuleInit(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            for (const message of this.duplicates)
                yield* Effect.logWarning(message)
            const enabled = this.ordered
                .filter((source) => source.isEnabled())
                .map((s) => s.sourceId)
            yield* Effect.logInfo(
                `Trigger sources: ${String(enabled.length)}/${String(this.ordered.length)} enabled — ${enabled.join(', ')}`
            )
            for (const source of this.ordered) {
                if (!source.isEnabled()) {
                    yield* Effect.logWarning(
                        `Trigger source '${source.sourceId}' is registered but disabled: ${source.disabledReason()}`
                    )
                }
            }
        })
    }

    supportedSources(): ReturnType<
        DeploymentTriggerRegistryShape['supportedSources']
    > {
        return this.ordered.map((source) => ({
            sourceId: source.sourceId,
            enabled: source.isEnabled(),
            reason: source.isEnabled() ? null : source.disabledReason(),
        }))
    }

    resolve(
        event: DeploymentTriggerEvent
    ): ReturnType<DeploymentTriggerRegistryShape['resolve']> {
        for (const source of this.ordered) {
            // A disabled source must not claim an event: it would report "matched" and
            // then fail in `toTriggerInput`, which is a worse error than "no source".
            if (!source.isEnabled()) continue
            if (source.matches(event)) return source
        }
        return null
    }

    toTriggerInput(
        event: DeploymentTriggerEvent
    ): ReturnType<DeploymentTriggerRegistryShape['toTriggerInput']> {
        return Effect.gen({ self: this }, function* () {
            const source = this.resolve(event)
            if (!source) return null
            const inputs = yield* source.toTriggerInput(event)
            return {
                sourceId: source.sourceId,
                inputs: inputs ?? [],
            }
        })
    }

    requireInput(
        event: DeploymentTriggerEvent
    ): ReturnType<DeploymentTriggerRegistryShape['requireInput']> {
        return Effect.gen({ self: this }, function* () {
            const result = yield* this.toTriggerInput(event)
            const first = result?.inputs[0]
            if (!result || !first) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: result
                            ? `Trigger source '${result.sourceId}' matched event '${event.provider}/${event.eventName}' but produced no deployment`
                            : `No deployment trigger source matched event '${event.provider}/${event.eventName}'. ` +
                              `Enabled sources: ${this.ordered
                                  .filter((s) => s.isEnabled())
                                  .map((s) => s.sourceId)
                                  .join(', ')}`,
                    })
                )
            }
            return first
        })
    }
}

export class DeploymentTriggerRegistry extends Context.Service<
    DeploymentTriggerRegistry,
    DeploymentTriggerRegistryShape
>()('runtime/DeploymentTriggerRegistry') {
    static readonly live = DeploymentTriggerRegistryImpl
}
