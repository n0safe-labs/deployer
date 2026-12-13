'use client'

import { Circle, CircleCheck } from 'lucide-react'

import { cn } from '@deployer/ui/dashboard'

import { FixControl, type FixEnv } from './fix-control'

import type { Requirement } from '../../overview/readiness'
import type { ReactNode } from 'react'

/**
 * One requirement: a mark (a tick or an empty circle, with a word for screen readers), its name,
 * one sentence, and for an unmet one its inline fix. A phone stacks the fix under the sentence.
 */
export function RequirementRow({
    requirement,
    env,
    className,
    action,
}: {
    requirement: Requirement
    env: FixEnv
    className?: string
    action?: ReactNode
}) {
    const unmet = requirement.state === 'unmet'
    return (
        <li
            className={cn(
                'flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6',
                className
            )}
        >
            <div className="flex min-w-0 items-start gap-3">
                {unmet ? (
                    <Circle
                        aria-hidden
                        className="text-muted-foreground mt-0.5 size-5 shrink-0"
                    />
                ) : (
                    <CircleCheck
                        aria-hidden
                        className="text-live mt-0.5 size-5 shrink-0"
                    />
                )}
                <div className="min-w-0">
                    <p className="font-medium">
                        {requirement.label}
                        <span className="sr-only">
                            {unmet
                                ? requirement.blocking
                                    ? ', needed before it can run'
                                    : ', to do'
                                : ', done'}
                        </span>
                    </p>
                    <p className="text-muted-foreground text-sm">
                        {requirement.why}
                    </p>
                </div>
            </div>
            {unmet ? (
                <div className="min-w-0 pl-8 sm:max-w-[24rem] sm:shrink-0 sm:pl-0">
                    {action ?? (
                        <FixControl requirement={requirement} env={env} />
                    )}
                </div>
            ) : null}
        </li>
    )
}
