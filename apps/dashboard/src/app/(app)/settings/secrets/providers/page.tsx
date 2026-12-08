'use client'

import {
    InlineAlert,
    PageFrame,
    PageHeader,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import {
    useSecretsProviderStatus,
    useSecretsProviders,
} from '@/domains/secrets-providers/hooks'

import { SecretsProviderCard } from './_components/provider-card'

/**
 * Settings → Secrets → Providers.
 *
 * Vault and Infisical are configured here; their references are used by the
 * service Variables/Build screens. Each status read is ONE live probe when the
 * page opens (or after a test/save), never a poll. The delete guard is the
 * runtime's: the dialog explains it, the server enforces it.
 */
export default function SecretsProvidersPage() {
    const providers = useSecretsProviders()
    const vaultStatus = useSecretsProviderStatus('vault')
    const infisicalStatus = useSecretsProviderStatus('infisical')
    const views = providers.data?.providers
    const vault = views?.find((view) => view.type === 'vault')
    const infisical = views?.find((view) => view.type === 'infisical')

    return (
        <PageFrame>
            <PageHeader
                title="External secrets"
                description="Vault and Infisical as sources for service environment variables and build secrets. Credentials are sealed at rest and never returned."
            />

            <InlineAlert tone="info" title="References resolve at deploy time">
                A value like vault://secret/prod/database#password or
                infisical://prod/database/DATABASE_PASSWORD is resolved in
                memory when the deployment or build runs. A missing key or a
                failed provider fails the deploy with the variable and key
                named; it never becomes an empty value or a literal string.
            </InlineAlert>

            {providers.isError && views === undefined ? (
                <ReadError
                    what="the secrets providers"
                    onRetry={() => void providers.refetch()}
                />
            ) : providers.isPending && views === undefined ? (
                <SkeletonRows rows={8} />
            ) : (
                <div className="grid items-start gap-4 xl:grid-cols-2">
                    {vault === undefined ? null : (
                        <SecretsProviderCard
                            key={`vault-${vault.updatedAt ?? 'unconfigured'}`}
                            view={vault}
                            status={vaultStatus.data}
                            statusError={vaultStatus.isError}
                            onRetryStatus={() => void vaultStatus.refetch()}
                        />
                    )}
                    {infisical === undefined ? null : (
                        <SecretsProviderCard
                            key={`infisical-${infisical.updatedAt ?? 'unconfigured'}`}
                            view={infisical}
                            status={infisicalStatus.data}
                            statusError={infisicalStatus.isError}
                            onRetryStatus={() => void infisicalStatus.refetch()}
                        />
                    )}
                </div>
            )}
        </PageFrame>
    )
}
