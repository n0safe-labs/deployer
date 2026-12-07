import { ArrowDown, ArrowRight, FlaskConical } from 'lucide-react'

import type { ReactNode } from 'react'

function Step({
    number,
    title,
    children,
}: {
    number: number
    title: string
    children: ReactNode
}) {
    return (
        <li className="border-border bg-muted/40 min-w-0 flex-1 rounded-lg border p-3">
            <p className="text-sm font-medium">
                <span className="text-muted-foreground tabular-nums">
                    {number}.{' '}
                </span>
                {title}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">{children}</div>
        </li>
    )
}

function Chip({
    children,
    mono = false,
}: {
    children: ReactNode
    mono?: boolean
}) {
    return (
        <span
            className={`border-border bg-card inline-flex h-6 items-center rounded-md border px-2 text-xs ${mono ? 'font-mono' : ''}`}
        >
            {children}
        </span>
    )
}

function Join() {
    return (
        <li
            aria-hidden
            className="text-muted-foreground flex items-center justify-center self-center"
        >
            <ArrowDown className="size-4 sm:hidden" />
            <ArrowRight className="hidden size-4 sm:block" />
        </li>
    )
}

/**
 * A short explanation, folded away by default: a group starts with production, you add others
 * when you need them, a service chooses where it runs and each choice becomes an instance.
 * Previews are a different thing and say so.
 */
export function EnvironmentExplainer({
    onPreviews,
}: {
    onPreviews?: () => void
}) {
    return (
        <details className="border-border bg-card group rounded-lg border">
            <summary className="focus-visible:outline-ring flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm font-medium focus-visible:outline-2">
                How environments work
                <ArrowDown
                    aria-hidden
                    className="text-muted-foreground size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                />
            </summary>
            <div className="border-border space-y-4 border-t px-4 py-4">
                <p className="max-w-prose text-sm">
                    A group starts with one environment, production. Add
                    another, named as you like, when you want a place to test
                    before production. Everything below the group inherits them.
                    A service chooses where it runs and gets one instance for
                    each choice, like{' '}
                    <span className="font-mono">shop@staging</span>. Production
                    is the one environment the platform treats differently: it
                    asks for approvals, and previews never write to it.
                </p>
                <ol
                    aria-label="From group to instance"
                    className="flex flex-col gap-2 sm:flex-row"
                >
                    <Step number={1} title="The group declares">
                        <Chip>production</Chip>
                        <Chip>staging, if you add it</Chip>
                    </Step>
                    <Join />
                    <Step number={2} title="A service chooses">
                        <Chip>
                            <span className="font-mono">shop</span>
                            &nbsp;runs in staging and production
                        </Chip>
                    </Step>
                    <Join />
                    <Step number={3} title="It gets instances">
                        <Chip mono>shop@staging</Chip>
                        <Chip mono>shop@production</Chip>
                    </Step>
                </ol>
                <p className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-sm">
                    <FlaskConical aria-hidden className="size-4 shrink-0" />
                    <span>
                        Previews are separate: a preview borrows an environment,
                        it is not one.
                    </span>
                    {onPreviews === undefined ? (
                        <span>See the Previews tab.</span>
                    ) : (
                        <button
                            type="button"
                            className="text-primary rounded-sm font-medium hover:underline"
                            onClick={onPreviews}
                        >
                            See the Previews tab
                        </button>
                    )}
                </p>
            </div>
        </details>
    )
}
