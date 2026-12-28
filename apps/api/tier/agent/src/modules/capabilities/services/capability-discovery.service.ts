import { Context, Effect } from 'effect'

import type {
    CapabilityDescribeInput,
    CapabilityDescribeOutput,
    CapabilitySearchInput,
    CapabilitySearchOutput,
    CapabilitySummary,
} from '@deployer/agent-contracts'

import {
    toPublicCapabilityDefinition,
    type CapabilityDefinition,
} from '../domain/capability'
import { CapabilityRegistry } from '../registry/capability-registry.service'

import type { CapabilityNotFound } from '../domain/errors/capability-not-found.error'

export type CapabilityDiscoveryShape = {
    readonly search: (
        input: CapabilitySearchInput
    ) => Effect.Effect<CapabilitySearchOutput, never, CapabilityRegistry>
    readonly describe: (
        input: CapabilityDescribeInput
    ) => Effect.Effect<
        CapabilityDescribeOutput,
        CapabilityNotFound,
        CapabilityRegistry
    >
}

function summaryOf(capability: CapabilityDefinition): CapabilitySummary {
    return {
        id: capability.id,
        name: capability.name,
        description: capability.description,
        domain: capability.domain,
        category: capability.category,
        risk: capability.risk,
        requiresConfirmation: capability.requiresConfirmation,
    }
}

function searchHaystack(capability: CapabilityDefinition): string {
    return [
        capability.id,
        capability.name,
        capability.description,
        ...capability.keywords,
    ]
        .join(' ')
        .toLowerCase()
}

function matchesKeywords(
    capability: CapabilityDefinition,
    requested: readonly string[]
): boolean {
    if (requested.length === 0) return true
    const have = new Set(
        capability.keywords.map((keyword) => keyword.trim().toLowerCase())
    )
    return requested.every((keyword) => have.has(keyword.trim().toLowerCase()))
}

/** Capability search and description over the explicit allowlist. */
export class CapabilityDiscoveryService extends Context.Service<
    CapabilityDiscoveryService,
    CapabilityDiscoveryShape
>()('agent/CapabilityDiscoveryService') {
    static readonly live = class CapabilityDiscoveryServiceImpl implements CapabilityDiscoveryShape {
        search(
            input: CapabilitySearchInput
        ): Effect.Effect<CapabilitySearchOutput, never, CapabilityRegistry> {
            return Effect.gen(function* () {
                const registry = yield* CapabilityRegistry
                const rawLimit =
                    typeof input.limit === 'number' ? input.limit : 20
                const limit = Math.min(Math.max(Math.trunc(rawLimit), 1), 50)
                const tokens = (input.query ?? '')
                    .toLowerCase()
                    .split(/\s+/)
                    .map((token) => token.trim())
                    .filter((token) => token.length > 0)
                const requestedKeywords = input.keywords ?? []

                const matched = registry.list().filter((capability) => {
                    if (
                        input.domain !== undefined &&
                        capability.domain !== input.domain
                    ) {
                        return false
                    }
                    if (
                        input.category !== undefined &&
                        capability.category !== input.category
                    ) {
                        return false
                    }
                    if (!matchesKeywords(capability, requestedKeywords)) {
                        return false
                    }
                    if (tokens.length === 0) return true
                    const haystack = searchHaystack(capability)
                    return tokens.every((token) => haystack.includes(token))
                })

                return {
                    items: matched
                        .slice(0, limit)
                        .map((capability) => summaryOf(capability)),
                    total: matched.length,
                    limit,
                }
            })
        }

        describe(
            input: CapabilityDescribeInput
        ): ReturnType<CapabilityDiscoveryShape['describe']> {
            return Effect.gen(function* () {
                const registry = yield* CapabilityRegistry
                const capability = yield* registry.find(input.capabilityId)
                return {
                    capability: toPublicCapabilityDefinition(capability),
                }
            })
        }
    }
}
