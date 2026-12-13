'use client'

import { CircleAlert, CircleCheck } from 'lucide-react'
import { useState } from 'react'

import { Button, Panel, Skeleton } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { SetupInlineFix } from '../setup/inline-fix'

import type { AttentionItem } from '../../overview/overview'

const COLLAPSED = 5

/**
 * Things in the tree worth a look, each a plain sentence with one link. Every row carries a word
 * for its kind and an icon, so it never relies on colour. `items` is `null` while the tree loads.
 */
export function AttentionList({
    items,
}: {
    items: readonly AttentionItem[] | null
}) {
    const [all, setAll] = useState(false)

    if (items === null) {
        return (
            <Panel title="Needs attention">
                <div aria-busy="true" className="divide-border divide-y">
                    {Array.from({ length: 3 }, (_, index) => (
                        <div
                            key={index}
                            className="flex items-center gap-3 p-4"
                        >
                            <Skeleton className="size-5" />
                            <Skeleton className="w-72 max-w-full" />
                        </div>
                    ))}
                </div>
            </Panel>
        )
    }

    if (items.length === 0) {
        return (
            <Panel title="Needs attention" meta="Nothing right now">
                <p className="text-muted-foreground flex items-center gap-2 px-4 py-3">
                    <CircleCheck
                        aria-hidden
                        className="text-live size-5 shrink-0"
                    />
                    Every group has an owner, every service has what it needs,
                    and nothing is empty.
                </p>
            </Panel>
        )
    }

    const shown = all ? items : items.slice(0, COLLAPSED)
    return (
        <Panel
            title="Needs attention"
            meta={`${String(items.length)} ${items.length === 1 ? 'thing' : 'things'} to look at`}
            footer={
                items.length > COLLAPSED ? (
                    <Button
                        variant="quiet"
                        size="sm"
                        aria-expanded={all}
                        onClick={() => {
                            setAll(!all)
                        }}
                    >
                        {all
                            ? 'Show fewer'
                            : `Show all ${String(items.length)}`}
                    </Button>
                ) : undefined
            }
        >
            <ul className="divide-border divide-y">
                {shown.map((item) => (
                    <li
                        key={item.id}
                        className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3"
                    >
                        <CircleAlert
                            aria-hidden
                            className="text-muted-foreground mt-0.5 size-5 shrink-0"
                        />
                        <div className="min-w-0 flex-1 basis-64">
                            <p>
                                <span className="border-border text-muted-foreground mr-2 inline-flex h-5 items-center rounded-md border px-1.5 align-middle text-xs whitespace-nowrap">
                                    {item.label}
                                </span>
                                {item.message}
                            </p>
                            <p className="text-muted-foreground mt-0.5 font-mono text-xs break-all">
                                {item.path.split('/').join(' / ')}
                            </p>
                            {item.setup === undefined ? null : (
                                <div className="mt-2 space-y-2">
                                    {item.setup.blocking ? (
                                        <p className="text-sm font-medium">
                                            Services here cannot run until this
                                            is fixed.
                                        </p>
                                    ) : null}
                                    {item.setup.requirementIds[0] ===
                                    undefined ? null : (
                                        <SetupInlineFix
                                            groupId={item.setup.groupId}
                                            requirementId={
                                                item.setup.requirementIds[0]
                                            }
                                        />
                                    )}
                                </div>
                            )}
                        </div>
                        <Button size="sm" asChild>
                            <AppLink href={item.href}>
                                {item.actionLabel}
                                <span className="sr-only">
                                    {' '}
                                    for {item.path}
                                </span>
                            </AppLink>
                        </Button>
                    </li>
                ))}
            </ul>
        </Panel>
    )
}
