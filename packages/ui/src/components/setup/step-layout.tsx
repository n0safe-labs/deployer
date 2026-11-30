'use client'

import type { ReactNode } from 'react'

import { cn } from '@n0safe-labs/ui/lib/utils'

import { InfoTip } from '@deployer/ui/components/setup/info-tip'

/**
 * The shared rhythm of every wizard step: an eyebrow that says where the
 * operator is, one heading (the wizard moves focus to it on each step), and a
 * single sentence of help. Steps used to hand-roll this, so spacing and type
 * drifted between screens.
 */
export function StepHeader({
    eyebrow,
    title,
    description,
    info,
    className,
}: {
    /** e.g. "Step 2 of 6 · Database". Optional: the rail already shows it. */
    eyebrow?: string
    title: string
    /** One short line. Anything longer belongs in `info`. */
    description?: ReactNode
    /** The detail, shown on hover or focus of an (i) beside the title. */
    info?: ReactNode
    className?: string
}) {
    return (
        <header className={cn('flex flex-col gap-2', className)}>
            {eyebrow ? (
                <p className="text-primary font-mono text-[11px] font-medium tracking-[0.18em] uppercase">
                    {eyebrow}
                </p>
            ) : null}
            <div className="flex items-center gap-2">
                <h2 className="text-2xl font-semibold tracking-tight text-balance md:text-[1.7rem]">
                    {title}
                </h2>
                {info ? (
                    <InfoTip label={`More about: ${title}`} side="right">
                        {info}
                    </InfoTip>
                ) : null}
            </div>
            {description ? (
                <p className="text-muted-foreground max-w-prose text-sm leading-relaxed text-pretty">
                    {description}
                </p>
            ) : null}
        </header>
    )
}
