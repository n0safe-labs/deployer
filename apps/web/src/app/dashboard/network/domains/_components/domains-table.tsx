'use client'

import { ListChecks, Network, RefreshCw, Trash2 } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { nextStep, ReachabilityBadge, VerificationBadge } from './domain-status'
import type { DomainRow, ReachabilityState } from './domain-types'

/**
 * Cross-project domain inventory (WEB-056/057). Certificate expiry and redirect
 * policy are named as not reported rather than invented: the domain contract
 * carries neither.
 */
export function DomainsTable({
    domains,
    reachability,
    verifyPending,
    checkPending,
    onVerify,
    onInspect,
    onRecheck,
    onSetup,
    onRemove,
}: {
    domains: readonly DomainRow[]
    reachability: Record<string, ReachabilityState>
    verifyPending: boolean
    checkPending: boolean
    onVerify: (domain: DomainRow) => void
    onInspect: (domain: DomainRow) => void
    onRecheck: (domain: DomainRow) => void
    onSetup: (domain: DomainRow) => void
    onRemove: (domain: DomainRow) => void
}) {
    return (
        <Card>
            <CardHeader>
                <CardTitle>Domains across this deployment</CardTitle>
                <CardDescription>
                    {domains.length} domain{domains.length === 1 ? '' : 's'}.
                    Ownership is proven with a DNS record; reachability (does it
                    resolve to this stack and answer over HTTP) is checked on
                    load. Certificate state and redirects are not in the domain
                    API yet.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <div className="overflow-x-auto">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Domain</TableHead>
                                <TableHead>Project</TableHead>
                                <TableHead>Ownership</TableHead>
                                <TableHead>Bindings</TableHead>
                                <TableHead>TLS certificate</TableHead>
                                <TableHead>Reachability</TableHead>
                                <TableHead>Next step</TableHead>
                                <TableHead className="text-right">
                                    Actions
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {domains.map((row) => {
                                const state = reachability[row.id]
                                return (
                                    <TableRow key={row.id}>
                                        <TableCell className="align-top font-medium">
                                            <span className="font-mono">
                                                {row.domain}
                                            </span>
                                            {row.isPrimary ? (
                                                <Badge
                                                    variant="secondary"
                                                    className="ml-2 align-middle text-[10px]"
                                                >
                                                    primary
                                                </Badge>
                                            ) : null}
                                        </TableCell>
                                        <TableCell className="text-muted-foreground align-top text-sm">
                                            {row.projectName ?? '—'}
                                        </TableCell>
                                        <TableCell className="align-top">
                                            <VerificationBadge
                                                status={row.verificationStatus}
                                            />
                                        </TableCell>
                                        <TableCell className="align-top">
                                            {row.bindings &&
                                            row.bindings.length > 0 ? (
                                                <div className="flex flex-wrap gap-1">
                                                    {row.bindings.map(
                                                        (binding) => (
                                                            <Badge
                                                                key={`${binding.serviceName}-${binding.fullUrl}`}
                                                                variant="outline"
                                                                className="text-[10px]"
                                                                title={binding.fullUrl}
                                                            >
                                                                {
                                                                    binding.serviceName
                                                                }
                                                            </Badge>
                                                        )
                                                    )}
                                                </div>
                                            ) : (
                                                <span className="text-muted-foreground text-xs">
                                                    Not bound
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell className="align-top">
                                            <Badge
                                                variant="outline"
                                                className="text-[10px]"
                                                title="The domain contract has no certificate status, issuer or expiry field."
                                            >
                                                Not reported
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="align-top">
                                            <ReachabilityBadge state={state} />
                                        </TableCell>
                                        <TableCell className="max-w-64 align-top">
                                            <p className="text-muted-foreground text-sm">
                                                {nextStep(
                                                    row.verificationStatus,
                                                    state
                                                )}
                                            </p>
                                        </TableCell>
                                        <TableCell className="align-top">
                                            <div className="flex flex-wrap justify-end gap-1">
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        onSetup(row)
                                                    }}
                                                >
                                                    <ListChecks className="size-3.5" />
                                                    Setup
                                                </Button>
                                                {row.verificationStatus !==
                                                'verified' ? (
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={() => {
                                                            onVerify(row)
                                                        }}
                                                        disabled={
                                                            verifyPending
                                                        }
                                                    >
                                                        <RefreshCw className="size-3.5" />
                                                        Verify
                                                    </Button>
                                                ) : null}
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        onInspect(row)
                                                    }}
                                                    disabled={checkPending}
                                                >
                                                    <Network className="size-3.5" />
                                                    DNS check
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    aria-label={`Re-check reachability of ${row.domain}`}
                                                    title="Re-check reachability"
                                                    onClick={() => {
                                                        onRecheck(row)
                                                    }}
                                                >
                                                    <RefreshCw
                                                        className={
                                                            state?.loading ===
                                                            true
                                                                ? 'size-3.5 animate-spin motion-reduce:animate-none'
                                                                : 'size-3.5'
                                                        }
                                                    />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    aria-label={`Remove ${row.domain}`}
                                                    onClick={() => {
                                                        onRemove(row)
                                                    }}
                                                >
                                                    <Trash2 className="size-3.5" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                )
                            })}
                        </TableBody>
                    </Table>
                </div>
            </CardContent>
        </Card>
    )
}
