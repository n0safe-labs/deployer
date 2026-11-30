import {
    defineInvalidations,
    type InvalidationConfig,
} from '@/domains/shared/helpers'

import { githubAppEndpoints } from './endpoints'

/**
 * GitHub provider invalidations (MF-06/MF-07).
 *
 * Every write that persists an app — manual, PAT, manifest callback, install
 * callback, edit, remove — names the list. `oauthInit` and `manifestInit` only
 * mint a URL, so they declare nothing.
 */
export const githubAppInvalidations: ReturnType<
    typeof defineInvalidations<
        typeof githubAppEndpoints,
        InvalidationConfig<typeof githubAppEndpoints>
    >
> = defineInvalidations(githubAppEndpoints, {
    create: ({ keys }) => [keys.list()],
    update: ({ keys }) => [keys.list()],
    delete: ({ keys }) => [keys.list()],
    createFromPat: ({ keys }) => [keys.list()],
    manifestCallback: ({ keys }) => [keys.list()],
    installCallback: ({ keys }) => [keys.list()],
})
