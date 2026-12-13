'use client'

import { ArrowRight, Check, Copy, Globe, ShieldCheck } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'

import { cn } from '@deployer/ui/dashboard'

import { TIER_GLYPH, TIER_LABEL } from './environments/kind'

import type { VisibleEnvironment } from '../environments/environments'

/**
 * How far a group reaches, as a quiet line of facts under its header instead of a card: its
 * internal name, the boundary it sits in, and the environments below it in promotion order.
 * Each fact is a small labelled run, so it reads as a sentence and wraps cleanly on a phone.
 */
export function ReachLine({
    internalName,
    boundary,
    environments,
    onEditNetwork,
}: {
    internalName: string
    /** Null when no group above sets a boundary. */
    boundary: { here: boolean; path: string } | null
    environments: readonly VisibleEnvironment[]
    onEditNetwork?: () => void
}) {
    const [copied, setCopied] = useState(false)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    useEffect(
        () => () => {
            clearTimeout(timer.current)
        },
        []
    )

    function copy() {
        try {
            void navigator.clipboard.writeText(internalName)
            setCopied(true)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => {
                setCopied(false)
            }, 1500)
        } catch {
            // Clipboard can be blocked; the name stays selectable.
        }
    }

    return (
        <dl className="border-border text-muted-foreground flex flex-wrap items-center gap-x-6 gap-y-2 border-y py-3 text-sm">
            <div className="flex min-w-0 items-center gap-2">
                <dt className="sr-only">Internal name</dt>
                <Globe aria-hidden className="size-4 shrink-0" />
                <dd className="flex min-w-0 items-center gap-1">
                    <span className="text-foreground truncate font-mono text-xs select-all">
                        {internalName}
                    </span>
                    <button
                        type="button"
                        onClick={copy}
                        aria-label={copied ? 'Copied' : 'Copy internal name'}
                        className="hover:text-foreground focus-visible:outline-ring grid size-6 shrink-0 place-items-center rounded-md focus-visible:outline-2"
                    >
                        {copied ? (
                            <Check aria-hidden className="size-3.5" />
                        ) : (
                            <Copy aria-hidden className="size-3.5" />
                        )}
                    </button>
                </dd>
            </div>

            <div className="flex min-w-0 items-center gap-2">
                <dt className="sr-only">Boundary</dt>
                <ShieldCheck aria-hidden className="size-4 shrink-0" />
                <dd>
                    {boundary === null ? (
                        'No boundary: everything can reach everything'
                    ) : boundary.here ? (
                        <span className="text-foreground">
                            This group is a boundary
                        </span>
                    ) : (
                        <>
                            Inside the boundary of{' '}
                            <span className="text-foreground font-mono text-xs">
                                {boundary.path}
                            </span>
                        </>
                    )}
                </dd>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                <dt className="sr-only">Environments</dt>
                {environments.length === 0 ? (
                    <dd>No environment yet</dd>
                ) : (
                    <dd className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        {environments.length === 1 ? (
                            <span className="text-muted-foreground">
                                Runs in
                            </span>
                        ) : null}
                        {environments.map((env, index) => {
                            const Glyph = TIER_GLYPH[env.tier]
                            return (
                                <Fragment key={env.name}>
                                    {/* The chain of arrows only means something with two or more environments. */}
                                    {index > 0 ? (
                                        <ArrowRight
                                            aria-hidden
                                            className="size-3 shrink-0"
                                        />
                                    ) : null}
                                    <span
                                        className={cn(
                                            'text-foreground inline-flex items-center gap-1'
                                        )}
                                    >
                                        <Glyph
                                            aria-hidden
                                            className="text-muted-foreground size-3.5"
                                        />
                                        {env.name}
                                        <span className="sr-only">
                                            {' '}
                                            ({TIER_LABEL[env.tier]})
                                        </span>
                                    </span>
                                </Fragment>
                            )
                        })}
                    </dd>
                )}
            </div>

            {onEditNetwork === undefined ? null : (
                <button
                    type="button"
                    onClick={onEditNetwork}
                    className="text-foreground hover:underline focus-visible:outline-ring ml-auto rounded-md text-sm focus-visible:outline-2"
                >
                    Network settings
                </button>
            )}
        </dl>
    )
}
