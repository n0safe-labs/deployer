'use client'

import { useMemo } from 'react'

import { useSchemaContext } from '@/domains/tree/schema'

import { useTree } from '../../core/store'

import { resolveUses, type ResolvedUse } from './uses-model'

/**
 * The providers a group ends up using (git host, container registry, DNS, secret manager, alert
 * channel) and where each comes from. For any screen that wants to show them; the header control
 * reads the same list. `label` is the kind ("Git host"), `value` the provider id and `valueLabel`
 * its name; `source` is `here`, `inherited`, `locked` or `none`.
 */
export function useGroupUses(groupId: string): ResolvedUse[] {
    const { state } = useTree()
    const { context } = useSchemaContext()
    return useMemo(
        () => resolveUses(state, groupId, context),
        [state, groupId, context]
    )
}
