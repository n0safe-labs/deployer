'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import type { ReleasePolicyWriteInput } from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { useGitProviders } from '@/domains/integrations/hooks'
import { useRegistries } from '@/domains/registries/hooks'

import { sourceEndpoints } from './endpoints'
import { sourceInvalidations } from './invalidations'

import type { SourceConnection } from './model'

/**
 * Every account a source can be read with, from the two places they are connected: GitHub apps,
 * tokens and GitLab accounts on one side, container registries on the other. The form asks one
 * question, "which account?", and this answers it.
 */
export function useSourceConnections(): {
    connections: SourceConnection[]
    loading: boolean
    unread: boolean
} {
    const git = useGitProviders()
    const registries = useRegistries()

    const connections = useMemo(() => {
        const out: SourceConnection[] = []
        for (const app of git.data?.githubApps ?? []) {
            out.push({
                id: app.id,
                kind: 'github',
                name: app.name,
                detail: app.kind === 'app' ? 'GitHub app' : 'Access token',
                active: app.isActive,
            })
        }
        for (const account of git.data?.gitlabAccounts ?? []) {
            out.push({
                id: account.id,
                kind: 'gitlab',
                name: account.name,
                detail: account.url,
                active: account.isActive,
            })
        }
        for (const registry of registries.data?.registries ?? []) {
            // Fleet stores the normalized host: that is what `connectionsFor` matches to tell the
            // providers apart, so it is also the label a person recognises.
            out.push({
                id: registry.id,
                kind: 'registry',
                name: registry.name,
                detail: registry.host,
                registryType: registry.kind,
                active: registry.isActive,
            })
        }
        return out
    }, [git.data, registries.data])

    return {
        connections,
        loading: git.isPending || registries.isPending,
        unread:
            git.data?.notChecked.includes('github') ??
            git.data?.notChecked.includes('gitlab') ??
            registries.isError,
    }
}

/**
 * The release policy the server stored for one service.
 *
 * The editor works on a draft; this is the persisted read that fills it. Disabled until
 * both ids are real, because a create wizard has no service yet.
 */
export function useServiceReleasePolicy(projectId: string, serviceId: string) {
    return useQuery({
        ...sourceEndpoints.policyRead.queryOptions({
            input: { params: { projectId, serviceId } },
        }),
        enabled: projectId !== '' && serviceId !== '',
    })
}

/**
 * Persist the release policy of one service.
 *
 * The write is version-guarded by the server; pass the `version` the read returned in
 * `expectedVersion`, or omit it for the first save. The schedule fields (`schedule`,
 * `timezone`, `catchUp`) travel in the same body as every other policy field — the
 * project service mirrors them into `services.provider_config` for the runtime clock.
 */
export function useSaveServiceReleasePolicy(
    projectId: string,
    serviceId: string,
    options: { onDone?: () => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        sourceEndpoints,
        sourceInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save release policy',
        success: 'Release policy saved',
        mutationFn: (body: ReleasePolicyWriteInput) =>
            sourceEndpoints.policyWrite.call({
                params: { projectId, serviceId },
                body,
            }),
        onSuccess: enhanced.policyWrite.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}
