/**
 * Bitbucket Cloud provider wiring.
 *
 * The provider lives in new files while another provider (Gitea) owns the
 * shared registration files. `ProvidersModule` imports these two arrays once
 * both providers land; nothing else in this folder needs to change.
 *
 * The arrays are metadata, not a Nest module: the Bitbucket services read the
 * parent module's `FleetDb`, `PublicAccessPoint`, `DomainRouting`,
 * `PreviewNaming`, `PreviewCleanupPolicy`, `DeploymentTriggerGateway` and
 * `PreviewProvisioningService`, so they must be provided in the SAME module as
 * the GitHub/GitLab stack.
 */
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { BitbucketAppsController } from './controllers/bitbucket-account.controller'
import { BitbucketRepositoriesController } from './controllers/bitbucket-repositories.controller'
import { BitbucketWebhooksController } from './controllers/bitbucket.webhooks.controller'
import {
    BitbucketAppsStore,
    BitbucketAppsStoreImpl,
} from './repositories/bitbucket-apps.repository'
import { BitbucketApi } from './services/bitbucket-api/bitbucket-api.service'
import { BitbucketPreviewReporter } from './services/bitbucket-preview-reporter/bitbucket-preview-reporter.service'
import { BitbucketSourceProviderService } from './services/bitbucket-source-provider.service'
import { BitbucketWebhookDispatchService } from './services/bitbucket-webhook-dispatch/bitbucket-webhook-dispatch.service'

/** Controllers to append to `ProvidersModule.controllers`. */
export const BITBUCKET_CONTROLLERS = [
    BitbucketAppsController,
    BitbucketRepositoriesController,
    BitbucketWebhooksController,
] as const

/** Providers to append to `ProvidersModule.providers`. */
export const BITBUCKET_PROVIDERS = [
    {
        provide: BitbucketAppsStore,
        useFactory: (
            services: ServiceClientRegistry,
            secrets: PlatformSecretShape
        ) =>
            new BitbucketAppsStoreImpl(
                new PeerReads(services, secrets, 'svc-fleet')
            ),
        inject: [ServiceClients, PlatformSecret],
    },
    { provide: BitbucketApi, useClass: BitbucketApi.live },
    {
        provide: BitbucketPreviewReporter,
        useClass: BitbucketPreviewReporter.live,
    },
    {
        provide: BitbucketSourceProviderService,
        useClass: BitbucketSourceProviderService.live,
    },
    {
        provide: BitbucketWebhookDispatchService,
        useClass: BitbucketWebhookDispatchService.live,
    },
]
