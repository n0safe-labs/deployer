'use client'

import { Button, Panel, StatusMark } from '@deployer/ui/dashboard'

import type { ChecklistItem } from '@deployer/bff-contracts/modules/onboarding'

import { AppLink } from '@/lib/nav/app-link'

import { checklistItemView, checklistSummary } from '../model'

/**
 * The onboarding checklist, read-only.
 *
 * Every item shows its server-derived status, its evidence (label and ref,
 * linked when the payload carries a link) and a link to the screen that
 * resolves it. There are no checkboxes and no client-side ticking: an item
 * the platform cannot verify says so, with the server's reason.
 */
export function OnboardingChecklist({
    items,
}: {
    items: readonly ChecklistItem[]
}) {
    return (
        <Panel title="Getting started" meta={checklistSummary(items)}>
            <ol className="divide-border divide-y">
                {items.map((item) => {
                    const view = checklistItemView(item)
                    return (
                        <li
                            key={item.id}
                            className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3"
                        >
                            <div className="min-w-0 flex-1 space-y-1">
                                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span
                                        className={
                                            item.status === 'satisfied'
                                                ? 'text-muted-foreground font-medium'
                                                : 'font-medium'
                                        }
                                    >
                                        {item.title}
                                    </span>
                                    <StatusMark
                                        tone={view.tone}
                                        word={view.word}
                                    />
                                </p>
                                <p className="text-muted-foreground text-sm">
                                    {item.description}
                                </p>
                                {view.evidenceLabel !== null ? (
                                    <p className="text-muted-foreground text-xs">
                                        {'Evidence: '}
                                        {view.evidenceHref !== null ? (
                                            <AppLink
                                                href={view.evidenceHref}
                                                className="text-primary font-medium hover:underline"
                                            >
                                                {view.evidenceLabel}
                                            </AppLink>
                                        ) : (
                                            <span className="text-foreground">
                                                {view.evidenceLabel}
                                            </span>
                                        )}
                                        {view.evidenceRef !== null ? (
                                            <>
                                                {' · '}
                                                <span className="font-mono">
                                                    {view.evidenceRef}
                                                </span>
                                            </>
                                        ) : null}
                                    </p>
                                ) : null}
                                {view.cannotVerify !== null ? (
                                    <p className="text-muted-foreground text-xs">
                                        {view.cannotVerify}
                                    </p>
                                ) : null}
                            </div>
                            <Button asChild variant="secondary" size="sm">
                                <AppLink
                                    href={item.href}
                                    aria-label={`Open ${item.title}`}
                                >
                                    Open
                                </AppLink>
                            </Button>
                        </li>
                    )
                })}
            </ol>
        </Panel>
    )
}
