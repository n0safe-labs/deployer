import { Context, Effect } from 'effect'

import { CapabilityNotFound } from '../domain/errors/capability-not-found.error'
import { DuplicateCapabilityError } from '../domain/errors/duplicate-capability.error'

import { builtinCapabilities } from './builtin-capabilities'

import type { CapabilityDefinition } from '../domain/capability'

export type CapabilityRegistryShape = {
    readonly list: () => readonly CapabilityDefinition[]
    readonly definitions: () => readonly CapabilityDefinition[]
    readonly find: (
        capabilityId: string
    ) => Effect.Effect<CapabilityDefinition, CapabilityNotFound>
}

/**
 * The explicit, in-code capability allowlist.
 *
 * Nothing is derived from providers, contracts or service methods; a duplicate
 * id fails construction instead of silently shadowing an entry.
 */
export class CapabilityRegistry extends Context.Service<
    CapabilityRegistry,
    CapabilityRegistryShape
>()('agent/CapabilityRegistry') {
    static readonly live = class CapabilityRegistryLive implements CapabilityRegistryShape {
        private readonly entries: Map<string, CapabilityDefinition>

        constructor(
            capabilities: readonly CapabilityDefinition[] = builtinCapabilities
        ) {
            this.entries = new Map()
            for (const capability of capabilities) {
                if (this.entries.has(capability.id)) {
                    throw new DuplicateCapabilityError({
                        capabilityId: capability.id,
                    })
                }
                this.entries.set(capability.id, capability)
            }
        }

        list(): readonly CapabilityDefinition[] {
            return [...this.entries.values()]
        }

        definitions(): readonly CapabilityDefinition[] {
            return [...this.entries.values()]
        }

        find(
            capabilityId: string
        ): Effect.Effect<CapabilityDefinition, CapabilityNotFound> {
            const capability = this.entries.get(capabilityId)
            return capability === undefined
                ? Effect.fail(new CapabilityNotFound({ capabilityId }))
                : Effect.succeed(capability)
        }
    }
}
