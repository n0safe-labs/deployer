'use client'

import { useMemo } from 'react'

import { useGitProviders } from '@/domains/integrations/hooks'
import { useRegistries } from '@/domains/registries/hooks'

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
