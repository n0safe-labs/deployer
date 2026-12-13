'use client'

import { ChevronRight } from 'lucide-react'
import Link from 'next/link'

import { settingsHref, type PathStep } from '../../routing-policy/routing'

/**
 * The ten steps a request takes, left to right. Each step shows its value and where it comes
 * from; a step that a setting decides links to that setting. Steps wrap onto new lines and
 * stack on a phone, and they are numbered so the order never depends on the arrows.
 */
export function RequestPath({
    steps,
    path,
}: {
    steps: readonly PathStep[]
    path: string
}) {
    return (
        <ol aria-label="Request path" className="flex flex-wrap gap-y-3">
            {steps.map((step, index) => (
                <li
                    key={step.index}
                    className="flex w-full items-stretch sm:w-auto"
                >
                    <div className="border-border bg-card flex w-full min-w-0 flex-col gap-1 rounded-lg border p-3 sm:w-44">
                        <p className="flex items-baseline gap-2">
                            <span className="text-muted-foreground text-xs tabular-nums">
                                {step.index}
                            </span>
                            <span className="font-medium">{step.title}</span>
                        </p>
                        <p className="text-sm break-words">{step.value}</p>
                        <p className="text-muted-foreground text-xs break-words">
                            {step.page === null ? (
                                <>From {step.from}</>
                            ) : (
                                <Link
                                    href={settingsHref(path, step.page)}
                                    className="hover:text-foreground underline underline-offset-2"
                                >
                                    From {step.from}
                                </Link>
                            )}
                        </p>
                    </div>
                    {index < steps.length - 1 ? (
                        <ChevronRight
                            aria-hidden
                            className="text-muted-foreground mx-1 hidden size-4 shrink-0 self-center sm:block"
                        />
                    ) : null}
                </li>
            ))}
        </ol>
    )
}
