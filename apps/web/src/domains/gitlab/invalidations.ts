import {
    defineInvalidations,
    type InvalidationConfig,
} from '@/domains/shared/helpers'

import { gitlabAppEndpoints } from './endpoints'

/**
 * GitLab provider invalidations (MF-06): connecting or removing an app changes
 * the list the page renders, so "removed" can never sit beside the row it
 * removed.
 */
export const gitlabInvalidations: ReturnType<
    typeof defineInvalidations<
        typeof gitlabAppEndpoints,
        InvalidationConfig<typeof gitlabAppEndpoints>
    >
> = defineInvalidations(gitlabAppEndpoints, {
    create: ({ keys }) => [keys.list()],
    delete: ({ keys }) => [keys.list()],
})
