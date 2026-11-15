'use client'

import { useEffect, useMemo } from 'react'

import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { useProjectDomains } from '@/domains/domain/hooks'
import { cn } from '@/lib/utils'

import {
    isVerifiedDomain,
    pruneUnverifiedDomains,
} from './steps/domains/verified-domains'
import { InlineError } from './workload/WorkloadStates'

interface DomainPickerProps {
    projectId: string
    value: string[]
    onChange: (domains: string[]) => void
    disabled?: boolean
}

/** Toggle chips for the project's verified domains. Unverified domains stay visible but cannot be selected. */
export function DomainPicker({
    projectId,
    value,
    onChange,
    disabled,
}: DomainPickerProps) {
    const query = useProjectDomains(projectId)
    const domains = useMemo(() => query.data ?? [], [query.data])

    // A stale selection (draft resume, removed/unverified domain) must never
    // reach the create payload.
    useEffect(() => {
        if (!query.isSuccess) return
        const pruned = pruneUnverifiedDomains(value, domains)
        if (pruned.length !== value.length) onChange(pruned)
    }, [query.isSuccess, domains, value, onChange])

    const toggle = (name: string) => {
        onChange(
            value.includes(name)
                ? value.filter((d) => d !== name)
                : [...value, name]
        )
    }

    if (query.isLoading) {
        return (
            <Skeleton
                role="status"
                aria-label="Loading domains"
                className="h-8 w-64"
            />
        )
    }
    if (query.error) {
        return (
            <InlineError
                title="Could not load domains"
                error={query.error}
                onRetry={() => {
                    void query.refetch()
                }}
            />
        )
    }

    return (
        <div className="space-y-2">
            <Label>Verified domains</Label>
            {domains.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No domains registered for this project yet. Add and verify
                    domains in Project → Domains first.
                </p>
            ) : (
                <div
                    className="flex flex-wrap gap-2"
                    role="group"
                    aria-label="Verified domains"
                >
                    {domains.map((domain) => {
                        const verified = isVerifiedDomain(domain)
                        const selected =
                            verified && value.includes(domain.domain)
                        return (
                            <button
                                key={domain.id}
                                type="button"
                                onClick={() => {
                                    toggle(domain.domain)
                                }}
                                disabled={!verified || Boolean(disabled)}
                                aria-pressed={selected}
                                title={
                                    verified
                                        ? undefined
                                        : `Not selectable — ${domain.verificationStatus}`
                                }
                                className={cn(
                                    'focus-visible:outline-ring rounded-full border px-3 py-1 text-sm font-medium transition-colors focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50',
                                    selected
                                        ? 'border-primary bg-primary/10 text-primary'
                                        : 'border-border text-muted-foreground hover:border-muted-foreground'
                                )}
                            >
                                {selected ? '✓ ' : ''}
                                {domain.domain}
                                {verified
                                    ? ''
                                    : ` (${domain.verificationStatus})`}
                            </button>
                        )
                    })}
                </div>
            )}
            <p className="text-muted-foreground text-sm">
                Only verified domains can be attached. Manage and verify domains
                on the project Domains page.
            </p>
        </div>
    )
}
