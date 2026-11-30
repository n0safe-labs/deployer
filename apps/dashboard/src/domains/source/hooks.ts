'use client'

import { useMemo } from 'react'

import { useGitProviders } from '@/domains/integrations/hooks'
import { useRegistries } from '@/domains/registries/hooks'

import { hostOf, normalizeUrl } from '../registries/mock-data'

import type { SourceConnection } from './model'

/**
 * Every account a source can be read with, from the two places they are connected: GitHub apps,
 * tokens and GitLab accounts (real, from the integrations API) and container registries (sample
 * data until the API has them). The form asks one question, "which account?", and this answers it.
 */
export function useSourceConnections(): { connections: SourceConnection[]; loading: boolean; unread: boolean } {
    const git = useGitProviders()
    const registries = useRegistries()

    const connections = useMemo(() => {
        const out: SourceConnection[] = []
        for (const app of git.data?.githubApps ?? []) {
            out.push({ id: app.id, kind: 'github', name: app.name, detail: app.kind === 'app' ? 'GitHub app' : 'Access token', active: app.isActive })
        }
        for (const account of git.data?.gitlabAccounts ?? []) {
            out.push({ id: account.id, kind: 'gitlab', name: account.name, detail: account.url, active: account.isActive })
        }
        for (const registry of registries.data ?? []) {
            // A custom account (ECR, GAR, ACR, a private registry) is identified by its host:
            // that is what `connectionsFor` matches to tell the providers apart.
            const host = hostOf(normalizeUrl(registry.url)) || registry.name
            out.push({ id: registry.id, kind: 'registry', name: registry.name, detail: host, registryType: registry.type, active: registry.status !== 'unauthorized' })
        }
        return out
    }, [git.data, registries.data])

    return {
        connections,
        loading: git.isPending || registries.isPending,
        unread: git.data?.notChecked.includes('github') === true || git.data?.notChecked.includes('gitlab') === true,
    }
}
