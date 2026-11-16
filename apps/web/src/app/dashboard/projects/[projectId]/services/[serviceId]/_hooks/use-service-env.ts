'use client'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { serviceEnvSchema } from '../_models/service-env'

/**
 * Environment switcher state shared by every service tab through the URL.
 *
 * `history: 'push'` makes the back button walk the environments the operator
 * looked at instead of skipping them.
 */
export function useServiceEnv() {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(serviceEnvSchema, {
        history: 'push',
    })
    return {
        env: query.env,
        setEnv: (env: string) => {
            setQuery({ env })
        },
    }
}
