'use client'

import { useMemo } from 'react'

import { useSchemaContext, useSettingsSchema } from '@/domains/tree/schema'

import {
    readiness,
    type Intent,
    type ReadinessContext,
    type Requirement,
} from '../../overview/readiness'
import { useTree } from '../../core/store'

import type { SettingsSchema } from '../../schema/types'
import type { TreeState } from '../../core/types'

export interface ReadinessView {
    state: TreeState
    apply: ReturnType<typeof useTree>['apply']
    context: ReadinessContext
    schema: SettingsSchema
    /** The connected providers are still being read: rows would say "could not check", so screens wait instead. */
    isPending: boolean
    requirements: Requirement[]
}

/**
 * Readiness for a group and an intent, with everything the inline fixes need (the tree, how to
 * change it, the schema and the connected providers). Recomputed whenever any of them changes.
 */
export function useReadiness(groupId: string, intent: Intent): ReadinessView {
    const { state, apply } = useTree()
    const { context: schemaContext, isPending } = useSchemaContext()
    const { schema } = useSettingsSchema()
    const context = useMemo<ReadinessContext>(
        () => ({ ...schemaContext, providersChecked: !isPending }),
        [schemaContext, isPending]
    )
    const intentKey = JSON.stringify(intent)
    // `intentKey` stands for the intent: a caller may build a new, equal object on every render.
    const requirements = useMemo(
        () =>
            readiness(state, groupId, context, JSON.parse(intentKey) as Intent),
        [state, groupId, context, intentKey]
    )
    return { state, apply, context, schema, isPending, requirements }
}
