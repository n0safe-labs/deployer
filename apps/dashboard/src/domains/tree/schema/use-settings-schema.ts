'use client'

import { useMemo } from 'react'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

import { BUNDLED_SCHEMA } from './default-schema'

import type { SettingsSchema } from './types'

/**
 * The settings schema the screens use. The platform serves it (`groups.schema`), so a new setting,
 * provider kind or rule needs no dashboard release. The bundled copy is the fallback: it is used
 * while the platform has not answered, when the read fails, and when the answer holds no specs.
 * The schema never changes during a session, so it is read once.
 */
export function useSettingsSchema(): {
    schema: SettingsSchema
    source: 'platform' | 'bundled'
} {
    const query = useQuery({
        ...orpc.groups.schema.queryOptions({ input: {} }),
        staleTime: Infinity,
    })
    const data = query.data
    return useMemo(() => {
        if (data !== undefined && data.specs.length > 0)
            return {
                schema: data as unknown as SettingsSchema,
                source: 'platform' as const,
            }
        return { schema: BUNDLED_SCHEMA, source: 'bundled' as const }
    }, [data])
}
