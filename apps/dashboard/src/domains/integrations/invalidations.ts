'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { integrationsEndpoints } from './endpoints'

/**
 * Git writes also change the app list the webhooks page shows; channel
 * writes change the list, the webhook channels and what the delivery log
 * can name. `githubManifestStart` (step 1 of "Create with GitHub") and
 * `pushTest` deliberately have no entry: neither writes a stored read.
 */
export const integrationsInvalidations = defineInvalidations(
    integrationsEndpoints,
    {
        githubAppCreate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
            keys.webhooks(),
        ],
        githubTokenCreate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
            keys.webhooks(),
        ],
        githubAppUpdate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
            keys.webhooks(),
        ],
        githubAppDelete: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
            keys.webhooks(),
        ],
        githubManifestFinish: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
            keys.webhooks(),
        ],
        githubInstallFinish: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
            keys.webhooks(),
        ],
        gitlabAccountCreate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        gitlabAccountDelete: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        giteaAccountCreate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        giteaAccountUpdate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        giteaAccountDelete: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        bitbucketAccountCreate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        bitbucketAccountUpdate: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        bitbucketAccountDelete: ({ keys }) => [
            keys.gitProvidersList(),
            keys.gitProvidersGet(),
        ],
        channelCreate: ({ keys }) => [
            keys.channels(),
            keys.webhooks(),
            keys.deliveries(),
        ],
        channelUpdate: ({ keys }) => [
            keys.channels(),
            keys.webhooks(),
            keys.deliveries(),
        ],
        channelDelete: ({ keys }) => [
            keys.channels(),
            keys.webhooks(),
            keys.deliveries(),
        ],
        channelTest: ({ keys }) => [
            keys.channels(),
            keys.webhooks(),
            keys.deliveries(),
        ],
        pushSubscribe: ({ keys }) => [keys.push()],
        pushUnsubscribe: ({ keys }) => [keys.push()],
    }
)
