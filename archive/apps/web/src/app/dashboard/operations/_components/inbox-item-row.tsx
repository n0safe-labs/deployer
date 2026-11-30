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

import { Time } from '@/components/dashboard/relative-time'
import { cn } from '@/lib/utils'

import { INBOX_KIND_LABELS } from '../_models/inbox-view'
import { splitDetail } from '../_utils/inbox-detail'
import { inboxAction } from '../_utils/inbox-hrefs'

const SNOOZE_HOURS = [1, 4, 24] as const

/**
 * One inbox row: severity gutter, the sentence, its evidence, and the control
 * that closes or quiets it.
 *
 * ── WHY THE GUTTER, NOT A DOT ──────────────────────────────────────────────
 * The row's severity is a 2 px rule on its leading edge, so it reads down the
 * list without a coloured glyph per line (one lamp per surface, REWORK §1).
 * The dot survives only where it is the sole label.
 *
 * ── WHY A BLOCKING ROW HAS NO QUIET MENU ───────────────────────────────────
 * The server refuses to snooze or dismiss a blocking row (409, acceptance 5),
 * so the UI never offers an action it knows will fail.
 */
export function InboxItemRow({
    item,
    canAct,
    quietable,
    busy,
    onOpenSheet,
    onSnooze,
    onDismiss,
}: {
    item: AttentionItem
    /** Resolved from the session: this account holds `owner.capability`. */
    canAct: boolean
    /** Only the open view offers snooze/dismiss. */
    quietable: boolean
    busy: boolean
    onOpenSheet: (item: AttentionItem) => void
    onSnooze: (item: AttentionItem, hours: number) => void
    onDismiss: (item: AttentionItem) => void
}) {
    const blocking = item.severity === 'blocking'
    const action = inboxAction(item)
    const missing = `Needs ${item.owner.capability}`

    return (
        <li
            data-severity={item.severity}
            className={cn(
                'flex flex-wrap items-start gap-x-3 gap-y-2 border-l-2 py-3 pr-1 pl-3',
                blocking ? 'border-status-danger' : 'border-status-pending'
            )}
        >
            <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{item.title}</p>
                    {item.seenAt === null ? (
                        <Badge variant="info">New</Badge>
                    ) : null}
                    {item.snoozedUntil === null ? null : (
                        <Badge variant="outline">
                            Snoozed, returns <Time iso={item.snoozedUntil} />
                        </Badge>
                    )}
                </div>
                <p className="text-muted-foreground text-xs leading-relaxed text-pretty">
                    {splitDetail(item.detail).map((part, index) =>
                        part.kind === 'time' ? (
                            <Time key={index} iso={part.iso} />
                        ) : (
                            <span key={index}>{part.text}</span>
                        )
                    )}
                </p>
                <p className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs">
                    <span>{INBOX_KIND_LABELS[item.kind]}</span>
                    <span aria-hidden>·</span>
                    <span>
                        first seen <Time iso={item.createdAt} />
                    </span>
                    <span aria-hidden>·</span>
                    <span className={canAct ? undefined : 'text-status-pending'}>
                        {canAct ? 'You can close this' : missing}
                    </span>
                </p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1.5 self-center [@media(pointer:coarse)]:gap-2">
                {action.kind === 'sheet' ? (
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!canAct}
                        title={canAct ? undefined : missing}
                        onClick={() => {
                            onOpenSheet(item)
                        }}
                    >
                        {action.verb}
                        <ArrowUpRight className="size-4" aria-hidden />
                    </Button>
                ) : canAct ? (
                    <Button asChild size="sm" variant="outline">
                        <Link href={action.href}>
                            {action.verb}
                            <ArrowUpRight className="size-4" aria-hidden />
                        </Link>
                    </Button>
                ) : (
                    <Button
                        size="sm"
                        variant="outline"
                        disabled
                        title={missing}
                    >
                        {action.verb}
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
                                <MoreHorizontal aria-hidden />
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
                                    <Clock aria-hidden />
                                    Snooze{' '}
                                    {hours === 24 ? '1 day' : `${String(hours)} h`}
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
                                <X aria-hidden />
                                Dismiss until it changes
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                ) : null}
            </div>
        </li>
    )
}
