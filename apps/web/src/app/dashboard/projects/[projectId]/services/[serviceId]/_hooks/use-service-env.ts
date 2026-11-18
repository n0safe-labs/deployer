'use client'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { serviceEnvSchema } from '../_models/service-env'

/**
 * Environment scope shared by every service tab through the URL.
 *
 * `history: 'replace'` is the filter rule (wave-4 §4.2): changing the scope
 * narrows the same view, so the back button should not walk through every
 * environment the operator glanced at. Tabs push; scope replaces.
 */
export function useServiceEnv() {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(serviceEnvSchema, {
        history: 'replace',
    })
    return {
        env: query.env,
        setEnv: (env: string) => {
            setQuery({ env })
        },
    }
}
