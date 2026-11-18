'use client'

import { useState } from 'react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { ExpiryBadge } from '@/components/dashboard/expiry-badge'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { authClient } from '@/lib/auth'

import { useDevtoolsResource } from '../use-devtools-resource'

/**
 * DevTools panel: API keys.
 *
 * Surfaces the data the API Key plugin owns — keys, their status, expiry, last
 * use and remaining quota — and lets a developer revoke one without leaving the
 * app. Before this panel the plugin worked but nothing displayed it, so a stale
 * dev key or a leaked CI key was invisible.
 *
 * ## Why plain state rather than TanStack Query
 *
 * `authClient.apiKey.*` are framework-agnostic Better Auth client methods, not
 * ORPC contracts, so there are no `queryOptions()` helpers to hand to
 * `useQuery`. A small effect + refetch is the honest shape here; wrapping them
 * in a synthetic query key would add a cache layer nothing else shares.
 *
 * The raw key is never rendered: the API returns it exactly once, at creation,
 * and this panel reads the list afterwards — which carries only the `start`
 * preview.
 */

interface ApiKeyRow {
    id: string
    name: string | null
    start: string | null
    enabled: boolean
    expiresAt: Date | null
    lastRequest: Date | null
    remaining: number | null
    requestCount: number
}

interface ApiKeysSnapshot {
    keys: ApiKeyRow[]
}

async function fetchApiKeys(): Promise<ApiKeysSnapshot> {
    // GET /api-key/list — query params, returns { apiKeys: ApiKey[] }.
    const result = await authClient.apiKey.list({
        query: { limit: 50, offset: 0 },
    })
    if (result.error) {
        throw new Error(result.error.message ?? 'Failed to load API keys')
    }
    return { keys: result.data.apiKeys }
}

export function ApiKeysPanel() {
    const [statusFilter, setStatusFilter] = useState<
        'all' | 'active' | 'disabled'
    >('all')
    const {
        data,
        error,
        loading,
        reload: load,
    } = useDevtoolsResource(fetchApiKeys)
    const keys = data?.keys ?? null
    const [revoking, setRevoking] = useState<string | null>(null)

    const handleRevoke = async (keyId: string) => {
        setRevoking(keyId)
        try {
            await authClient.apiKey.delete({ keyId })
            load()
        } finally {
            setRevoking(null)
        }
    }

    if (loading && keys === null) {
        return (
            <div className="space-y-2 p-4">
                {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-10 w-full" />
                ))}
            </div>
        )
    }

    if (error) {
        return (
            <div className="p-4">
                <Alert variant="destructive">
                    <AlertTitle>Failed to load API keys</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            </div>
        )
    }

    const all = keys ?? []
    const visible = all.filter((k) =>
        statusFilter === 'all'
            ? true
            : statusFilter === 'active'
              ? k.enabled
              : !k.enabled
    )

    const columns: readonly DataTableColumn<ApiKeyRow>[] = [
        {
            id: 'name',
            header: 'Name',
            priority: 1,
            cell: (key) => (
                <span className="font-medium">{key.name ?? '—'}</span>
            ),
        },
        {
            id: 'preview',
            header: 'Preview',
            priority: 2,
            cell: (key) => (
                <span className="font-mono text-xs">
                    {key.start ?? '—'}…
                </span>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            priority: 3,
            cell: (key) =>
                key.enabled ? (
                    <Badge variant="default">active</Badge>
                ) : (
                    <Badge variant="secondary">disabled</Badge>
                ),
        },
        {
            id: 'expires',
            header: 'Expires',
            priority: 4,
            cell: (key) => (
                <ExpiryBadge at={key.expiresAt} fallback="never" />
            ),
        },
        {
            id: 'last-used',
            header: 'Last used',
            priority: 5,
            cell: (key) => (
                <span className="text-xs">
                    <Time iso={key.lastRequest} fallback="never" />
                </span>
            ),
        },
        {
            id: 'used',
            header: 'Used',
            priority: 6,
            cell: (key) => (
                <span className="text-xs">
                    {key.remaining === null
                        ? `${String(key.requestCount)} (uncapped)`
                        : `${String(key.requestCount)} / ${String(key.requestCount + key.remaining)}`}
                </span>
            ),
        },
    ]

    return (
        <div className="flex h-full flex-col gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
                <div className="text-sm">
                    <span className="font-medium">{visible.length}</span>
                    <span className="text-muted-foreground">
                        {' '}
                        of {all.length} keys
                    </span>
                </div>
                <div className="flex items-center gap-2">
                    <Select
                        value={statusFilter}
                        onValueChange={(v) => {
                            setStatusFilter(v as typeof statusFilter)
                        }}
                    >
                        <SelectTrigger
                            className="h-8 w-[130px]"
                            aria-label="Filter by status"
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All</SelectItem>
                            <SelectItem value="active">Active</SelectItem>
                            <SelectItem value="disabled">Disabled</SelectItem>
                        </SelectContent>
                    </Select>
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={load}
                        disabled={loading}
                    >
                        {loading ? 'Refreshing…' : 'Refresh'}
                    </Button>
                </div>
            </div>

            <DataTableShell
                className="min-h-0 flex-1"
                label="API keys"
                caption="Keys issued by this deployment, with the preview, status, expiry and request count of each."
                rows={visible}
                columns={columns}
                rowKey={(key) => key.id}
                mobileFamily="A"
                rowActionsHeader={null}
                filtered={{
                    active: statusFilter !== 'all',
                    onClear: () => {
                        setStatusFilter('all')
                    },
                    label: 'No API keys with this status',
                }}
                empty={
                    <p className="text-muted-foreground text-sm">
                        No API keys.
                    </p>
                }
                rowActions={(key) => (
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={!key.enabled || revoking === key.id}
                        onClick={() => void handleRevoke(key.id)}
                    >
                        {revoking === key.id ? 'Revoking…' : 'Revoke'}
                    </Button>
                )}
            />
        </div>
    )
}

export default ApiKeysPanel
