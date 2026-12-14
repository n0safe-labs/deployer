/**
 * Bitbucket Cloud runtime wiring.
 *
 * The provider lives in new files while the Gitea provider owns the shared
 * registration files. Two registries need one entry each once both providers
 * land:
 *
 *   - `apps/api/tier/runtime/src/modules/providers/providers.module.ts`
 *     adds `BITBUCKET_PROVIDERS` and exports `BitbucketCredentials`;
 *   - `apps/api/tier/runtime/src/modules/providers/code/shared/code-provider-registry.service.ts`
 *     adds `BITBUCKET_CODE_PROVIDER_REGISTRATION` to `REGISTERED_PROVIDERS`
 *     (and `BitbucketSourceProvider` to the requirements union);
 *   - `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts`
 *     adds `BITBUCKET_TRIGGER_SOURCE` to the trigger source list.
 *
 * `BITBUCKET-WIRING.md` has the exact snippets.
 */
import { BitbucketCredentials } from './services/bitbucket-credentials.service'
import { BitbucketSourceProvider } from './services/bitbucket-source-provider.service'

export const BITBUCKET_PROVIDERS = [
    { provide: BitbucketCredentials, useClass: BitbucketCredentials.live },
    {
        provide: BitbucketSourceProvider,
        useClass: BitbucketSourceProvider.live,
    },
] as const

export const BITBUCKET_CODE_PROVIDER_REGISTRATION = {
    sourceType: 'bitbucket',
    provider: BitbucketSourceProvider,
} as const

export { BitbucketPushTriggerSource } from '../../../deployment/triggers/bitbucket-push-trigger/bitbucket-push-trigger.source'
