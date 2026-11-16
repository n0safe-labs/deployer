import { Context, Effect } from 'effect'

import type { ChannelAdapter, ChannelKind } from '../types'

export type ChannelAdapterRegistryShape = {
    readonly register: (adapter: ChannelAdapter) => Effect.Effect<void>
    readonly get: (kind: ChannelKind) => ChannelAdapter | null
    readonly kinds: readonly ChannelKind[]
}

/**
 * The adapters a notification may be delivered through, by kind.
 *
 * In-process and built at boot: a kind without a registered adapter is an honest
 * delivery failure recorded against the channel, never a silent skip.
 */
export class ChannelAdapterRegistry extends Context.Service<
    ChannelAdapterRegistry,
    ChannelAdapterRegistryShape
>()('shared/ChannelAdapterRegistry') {
    static readonly live = class ChannelAdapterRegistryImpl implements ChannelAdapterRegistryShape {
        private readonly adapters = new Map<ChannelKind, ChannelAdapter>()

        register(adapter: ChannelAdapter): Effect.Effect<void> {
            return Effect.sync(() => {
                this.adapters.set(adapter.kind, adapter)
            })
        }

        get(kind: ChannelKind): ChannelAdapter | null {
            return this.adapters.get(kind) ?? null
        }

        get kinds(): readonly ChannelKind[] {
            return [...this.adapters.keys()]
        }
    }
}
