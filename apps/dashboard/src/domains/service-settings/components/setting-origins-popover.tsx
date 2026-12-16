'use client'

import { useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@deployer/ui/dashboard'

import { useExplainSetting } from '../hooks'
import { originDisplay } from '../model'

function valueText(value: unknown): string {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    try {
        return JSON.stringify(value) ?? String(value)
    } catch {
        return String(value)
    }
}

/**
 * "From group · storefront" as a trigger that explains the value on demand.
 *
 * The read starts only when the popover opens. A secret setting never renders
 * a value: the server omits it and `originDisplay` strips it client-side as
 * well. Layer, action and why are always shown in order.
 */
export function SettingOriginsPopover({
    serviceId,
    settingKey,
    environmentKind,
    secret,
    label,
}: {
    serviceId: string
    settingKey: string
    environmentKind: string | null
    secret: boolean
    label: string
}) {
    const [open, setOpen] = useState(false)
    const explanation = useExplainSetting(
        serviceId,
        settingKey,
        environmentKind,
        open
    )
    const display =
        explanation.data === undefined
            ? null
            : originDisplay(explanation.data, secret)

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground text-left text-xs hover:underline"
                    aria-label={`Why ${settingKey} has its value`}
                >
                    From {label}
                </button>
            </PopoverTrigger>
            <PopoverContent
                align="start"
                aria-label={`Where ${settingKey} comes from`}
                className="w-[min(26rem,calc(100vw-1rem))] space-y-3"
            >
                <p className="font-mono text-xs font-medium">{settingKey}</p>
                {explanation.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading the origin…
                    </p>
                ) : explanation.isError ? (
                    <p role="alert" className="text-fault text-sm">
                        {explanation.error instanceof Error
                            ? explanation.error.message
                            : 'The origin could not be read. Try again.'}
                    </p>
                ) : display === null ? (
                    <p className="text-muted-foreground text-sm">
                        No origin was returned for this key.
                    </p>
                ) : (
                    <>
                        <p className="text-muted-foreground text-xs">
                            Source: {display.source ?? 'platform default'}
                            {display.value !== undefined
                                ? ` · ${valueText(display.value)}`
                                : secret
                                  ? ' · secret value hidden'
                                  : ''}
                        </p>
                        {display.steps.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No layer sets a value.
                            </p>
                        ) : (
                            <ol className="space-y-1.5 text-sm">
                                {display.steps.map((step, index) => (
                                    <li key={`${step.layer}-${String(index)}`}>
                                        <span className="font-mono text-xs">
                                            {step.layer}
                                        </span>{' '}
                                        — {step.action}
                                        {step.value !== undefined
                                            ? ` · ${valueText(step.value)}`
                                            : ''}
                                        <p className="text-muted-foreground text-xs">
                                            {step.why}
                                        </p>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </>
                )}
            </PopoverContent>
        </Popover>
    )
}
