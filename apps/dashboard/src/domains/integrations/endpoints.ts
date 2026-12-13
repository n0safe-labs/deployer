'use client'

import { orpc } from '@/lib/orpc'

/** Flat alias record for every operation the integrations hooks call. */
export const integrationsEndpoints = {
    gitProvidersList: orpc.integrations.gitProviders.list,
    gitProvidersGet: orpc.integrations.gitProviders.get,
    githubAppCheck: orpc.integrations.githubAppCheck,
    githubRepos: orpc.integrations.githubRepos,
    githubBranches: orpc.integrations.githubBranches,
    githubDetect: orpc.integrations.githubDetect,
    githubAppCreate: orpc.integrations.githubAppCreate,
    githubTokenCreate: orpc.integrations.githubTokenCreate,
    githubAppUpdate: orpc.integrations.githubAppUpdate,
    githubAppDelete: orpc.integrations.githubAppDelete,
    githubManifestStart: orpc.integrations.githubManifestStart,
    githubManifestFinish: orpc.integrations.githubManifestFinish,
    githubInstallFinish: orpc.integrations.githubInstallFinish,
    gitlabAccountCreate: orpc.integrations.gitlabAccountCreate,
    gitlabAccountDelete: orpc.integrations.gitlabAccountDelete,
    channels: orpc.integrations.channels,
    channelCreate: orpc.integrations.channelCreate,
    channelUpdate: orpc.integrations.channelUpdate,
    channelDelete: orpc.integrations.channelDelete,
    channelTest: orpc.integrations.channelTest,
    deliveries: orpc.integrations.deliveries,
    webhooks: orpc.integrations.webhooks,
    push: orpc.integrations.push,
    pushSubscribe: orpc.integrations.pushSubscribe,
    pushUnsubscribe: orpc.integrations.pushUnsubscribe,
    pushTest: orpc.integrations.pushTest,
} as const

export type IntegrationsEndpoints = typeof integrationsEndpoints
