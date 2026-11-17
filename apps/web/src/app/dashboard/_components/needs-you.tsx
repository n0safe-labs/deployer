'use client'

import { ArrowUpRight } from 'lucide-react'

import { StatusDot } from '@/components/dashboard'

import { AttentionLink } from './attention-link'
import { Panel, PanelHeader } from './panel'

import type { AttentionItem } from '../_utils/platform-verdict'

/**
 * The concrete rows behind a non-healthy verdict. Each one names the problem,
 * says what it means, and links straight to the page that fixes it — the band
 * above states the verdict, this list is the work.
 */
export function NeedsYou({ items }: { items: AttentionItem[] }) {
    return (
        <Panel>
            <PanelHeader
                title="Needs you"
                meta={`${String(items.length)} open`}
            />
            <ul className="divide-border/40 divide-y">
                {items.map((item) => (
                    <li
                        key={item.key}
                        className="hover:bg-accent/25 flex flex-wrap items-start gap-x-3 gap-y-1.5 px-4 py-3 transition-colors"
                    >
                        <StatusDot
                            tone={item.tone === 'danger' ? 'danger' : 'pending'}
                            className="mt-1.5"
                        />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{item.label}</p>
                            <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed text-pretty">
                                {item.detail}
                            </p>
                        </div>
                        <div className="ml-auto shrink-0 self-center">
                            <AttentionLink item={item}>
                                <span className="inline-flex items-center gap-0.5 text-right">
                                    {item.targetLabel}
                                    <ArrowUpRight
                                        className="size-3.5 shrink-0"
                                        aria-hidden
                                    />
                                </span>
                            </AttentionLink>
                        </div>
                    </li>
                ))}
            </ul>
        </Panel>
    )
}
