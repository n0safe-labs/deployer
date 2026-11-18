'use client'

import { ArrowUpRight, Clock, MoreHorizontal, X } from 'lucide-react'
import Link from 'next/link'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import type { AttentionItem } from '@deployer/bff-contracts'

import { StatusDot } from '@/components/dashboard'

import { RelativeTime } from '@/components/dashboard/relative-time'
import { INBOX_KIND_LABELS } from '../_models/inbox-view'

/** Where each kind is actually closed; approvals open the decision dialog instead. */
const ACTION_LABEL: Record<AttentionItem['kind'], string> = {
    approval: 'Review',
    admission: 'Open nodes',
    deployment: 'Open deployments',
    node: 'Open node',
    edge: 'Open network',
    mesh: 'Open network',
}

const SNOOZE_HOURS = [1, 4, 24] as const

/**
 * One inbox row: severity, title, evidence, owner/age, and the control that
 * closes or quiets it.
 *
 * Blocking rows get no quiet menu — the server refuses them (32:151-153), so the
 * UI never offers an action it knows will fail.
 */
export function InboxItemRow({
    item,
    canAct,
    quietable,
    busy,
    onReview,
    onSnooze,
    onDismiss,
}: {
    item: AttentionItem
    /** Resolved from the session: `owner.capability` held by this account. */
    canAct: boolean
    /** Only the open view offers snooze/dismiss. */
    quietable: boolean
    busy: boolean
    onReview: (item: AttentionItem) => void
    onSnooze: (item: AttentionItem, hours: number) => void
    onDismiss: (item: AttentionItem) => void
}) {
    const blocking = item.severity === 'blocking'
    return (
        <li className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3">
            <StatusDot
                tone={blocking ? 'danger' : 'pending'}
                className="mt-1.5"
                label={blocking ? 'Blocking' : 'Action needed'}
            />
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{item.title}</p>
                    {item.seenAt === null ? (
                        <Badge variant="info">New</Badge>
                    ) : null}
                    {item.snoozedUntil === null ? null : (
                        <Badge variant="outline">
                            Snoozed until{' '}
                            <RelativeTime value={item.snoozedUntil} />
                        </Badge>
                    )}
                </div>
                <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed text-pretty">
                    {item.detail}
                </p>
                <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-1.5 text-xs">
                    <span>
                        {canAct
                            ? 'You can close this'
                            : `Needs ${item.owner.capability}`}
                    </span>
                    <span aria-hidden>·</span>
                    <span>{INBOX_KIND_LABELS[item.kind]}</span>
                    <span aria-hidden>·</span>
                    <span>
                        first seen <RelativeTime value={item.createdAt} />
                    </span>
                    {blocking ? (
                        <>
                            <span aria-hidden>·</span>
                            <span>cannot be snoozed or dismissed</span>
                        </>
                    ) : null}
                </p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1.5 self-center">
                {item.kind === 'approval' ? (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                            onReview(item)
                        }}
                    >
                        {ACTION_LABEL[item.kind]}
                        <ArrowUpRight className="size-3.5" />
                    </Button>
                ) : (
                    <Button asChild size="sm" variant="outline">
                        <Link href={item.href}>
                            {ACTION_LABEL[item.kind]}
                            <ArrowUpRight className="size-3.5" />
                        </Link>
                    </Button>
                )}
                {quietable && !blocking ? (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Snooze or dismiss: ${item.title}`}
                                disabled={busy}
                            >
                                <MoreHorizontal />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            {SNOOZE_HOURS.map((hours) => (
                                <DropdownMenuItem
                                    key={hours}
                                    disabled={busy}
                                    onSelect={() => {
                                        onSnooze(item, hours)
                                    }}
                                >
                                    <Clock />
                                    Snooze{' '}
                                    {hours === 24 ? '1 day' : `${hours} h`}
                                </DropdownMenuItem>
                            ))}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                variant="destructive"
                                disabled={busy}
                                onSelect={() => {
                                    onDismiss(item)
                                }}
                            >
                                <X />
                                Dismiss until it changes
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                ) : null}
            </div>
        </li>
    )
}
