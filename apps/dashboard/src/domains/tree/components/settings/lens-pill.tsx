'use client'

import { Select, cn } from '@deployer/ui/dashboard'

import { lensId, type Lens, type LensChoice } from './lens-model'

/**
 * The environment lens as one compact pill ("Everywhere"). Not rendered when the node sees a single
 * environment. While a lens is on, the pill is filled so the page is never silently editing a
 * different layer.
 */
export function LensPill({
    choices,
    lens,
    onChange,
}: {
    choices: readonly LensChoice[]
    lens: Lens
    onChange: (next: Lens) => void
}) {
    if (choices.length === 0) return null
    const active = lens.type !== 'all'
    return (
        <Select
            aria-label="Environment"
            value={lensId(lens)}
            onValueChange={(id) => {
                onChange(
                    choices.find((choice) => choice.id === id)?.lens ??
                        choices[0]?.lens ??
                        lens
                )
            }}
            options={choices.map((choice) => {
                if (choice.id === 'all')
                    return {
                        value: choice.id,
                        label: choice.label,
                        description: 'Values apply to every environment.',
                    }
                if (choice.id === 'production' || choice.id === 'other')
                    return {
                        value: choice.id,
                        label: choice.label,
                        description: 'Every environment of this tier.',
                    }
                return { value: choice.id, label: choice.label }
            })}
            className={cn(
                'h-8 w-auto min-w-36 rounded-full',
                active && 'border-live bg-live-soft font-medium'
            )}
        />
    )
}
