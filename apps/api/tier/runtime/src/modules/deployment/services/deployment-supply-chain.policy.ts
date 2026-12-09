import { isRecord } from '@n0safe-labs/type-guards'

import {
    supplyChainPolicySchema,
    type SupplyChainPolicy,
} from '@deployer/contracts-entities'

/**
 * C10: normalize `builderConfig.supplyChain`.
 *
 * An absent field is the default (SBOM optional, cosign warn) so an existing service
 * keeps deploying; a partial row keeps its intent and the schema fills the rest. A
 * malformed `enabled: false` is honoured, because silently turning the gate back on
 * would surprise the operator who disabled it.
 */
export function resolveSupplyChainPolicy(value: unknown): SupplyChainPolicy {
    if (!isRecord(value)) {
        return supplyChainPolicySchema.parse({})
    }
    const parsed = supplyChainPolicySchema.safeParse(value)
    if (parsed.success) return parsed.data
    return {
        ...supplyChainPolicySchema.parse({}),
        enabled: value.enabled !== false,
    }
}
