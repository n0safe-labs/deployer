'use client'

import { Check, Copy, MonitorSmartphone } from 'lucide-react'
import { useState } from 'react'

import { useUrlPathname } from './use-url-pathname'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { cn } from '@/lib/utils'

import { PageBody } from './PageBody'
import { PageHeader } from './PageHeader'

import type { ReactNode } from 'react'

/**
 * `RequiresDesktop` — the one refusal branch (wave-4/39 §3.1, wave-3/10 §2).
 *
 * A phone is a pager: it glances, decides and acknowledges. Authoring,
 * credential rotation, permission matrices and the setup wizard are none of
 * those, and shrinking them produces a page where a misplaced thumb writes. The
 * refusal replaces the surface instead of disabling half of it — no dead
 * control, no `aria-disabled` lie.
 *
 * ── WHY CSS AND NOT A JS MEDIA QUERY ────────────────────────────────────────
 * The swap is `hidden lg:block` / `lg:hidden`, so the branch the browser paints
 * is decided by the same rule that decides the layout, with no hydration flip
 * and no first frame of the wrong surface. `display: none` also takes the
 * editor out of the tab order and the accessibility tree, so the mounted form
 * cannot be reached by a keyboard on a touch device.
 *
 * The escape is deliberate: a copyable URL for the email to yourself, and the
 * exact command where one exists (`docker exec`, `deployer config`).
 */
export function RequiresDesktop({
    eyebrow,
    title,
    reason,
    escape,
    children,
}: {
    /** Section kind, e.g. "Service configuration". */
    eyebrow?: ReactNode
    /** The refused surface's own title — the phone must know what it cannot do. */
    title: ReactNode
    /** One sentence: why this surface is refused, in the operator's words. */
    reason: ReactNode
    /** The command, or a link to the read-only alternative. */
    escape?: ReactNode
    children: ReactNode
}) {
    return (
        <>
            <div className="lg:hidden">
                <PageBody width="prose" className="py-2">
                    <PageHeader
                        eyebrow={eyebrow ?? 'Desktop only'}
                        title={title}
                        description={reason}
                    />
                    <RefusalCard escape={escape} />
                </PageBody>
            </div>
            <div className="hidden lg:block">{children}</div>
        </>
    )
}

function RefusalCard({ escape }: { escape?: ReactNode }) {
    const pathname = useUrlPathname()
    const [copied, setCopied] = useState(false)

    /**
     * `window.location.href` at click time, not `usePathname` at render time:
     * the query string (`?tab=`, `?env=`) is part of the address being refused
     * and is what makes the link open the same surface on a desktop. The path is
     * shown instead of the full URL because the host is not knowable at render.
     */
    function copy() {
        const url =
            typeof window === 'undefined'
                ? pathname
                : window.location.href
        // An insecure context (plain http on a LAN address) has no clipboard:
        // the call throws, the path below stays selectable for a manual copy.
        try {
            void navigator.clipboard
                .writeText(url)
                .then(() => {
                    setCopied(true)
                })
                .catch(() => {
                    setCopied(false)
                })
        } catch {
            setCopied(false)
        }
    }

    return (
        <div className="border-border/70 bg-card rounded-xl border p-4">
            <div className="flex items-start gap-3">
                <MonitorSmartphone
                    className="text-muted-foreground mt-0.5 size-5 shrink-0"
                    aria-hidden
                />
                <div className="min-w-0 space-y-3">
                    <p className="text-sm">
                        Nothing here can be changed from a phone. Open this
                        address on a desktop to edit it.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                        <code className="border-border/70 bg-muted/40 text-muted-foreground min-w-0 flex-1 truncate rounded-md border px-2 py-1.5 font-mono text-xs">
                            {pathname}
                        </code>
                        <Button type="button" variant="outline" onClick={copy}>
                            {copied ? (
                                <Check className="size-4" aria-hidden />
                            ) : (
                                <Copy className="size-4" aria-hidden />
                            )}
                            <span aria-live="polite">
                                {copied ? 'Copied' : 'Copy link'}
                            </span>
                        </Button>
                    </div>
                    {escape === undefined ? null : (
                        <div className="text-muted-foreground text-xs leading-relaxed">
                            {escape}
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

/**
 * `DesktopOnly` — the control-level sibling, for a kept read-only surface whose
 * one authoring control (record editor, image pull, secret rotation) has no
 * phone form. The control is not rendered below `lg`; the optional `note` says
 * what to do instead, so the absence reads as a decision, not a bug.
 */
export function DesktopOnly({
    note,
    className,
    children,
}: {
    /** Shown below `lg` in place of the control. */
    note?: ReactNode
    className?: string
    children: ReactNode
}) {
    return (
        <>
            {note === undefined ? null : (
                <p
                    className={cn(
                        'text-muted-foreground text-xs leading-relaxed lg:hidden',
                        className
                    )}
                >
                    {note}
                </p>
            )}
            <div className={cn('hidden lg:contents', className)}>{children}</div>
        </>
    )
}
