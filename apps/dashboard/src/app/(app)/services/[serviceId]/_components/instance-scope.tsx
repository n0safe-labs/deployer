'use client'

import { Check } from 'lucide-react'

import { cn } from '@deployer/ui/dashboard'

import type { Instance } from '@/domains/tree/environments/environments'

const CHIP =
    'inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium'

/**
 * Which instance of the service the page talks about. A service with no environment has one shared
 * instance and shows it as a fixed "Shared" chip. Otherwise there is one chip for each instance
 * and one for all of them. The chosen chip carries a check mark as well as its border, so the
 * choice never rests on colour alone.
 */
export function InstanceScope({
    instances,
    value,
    onChange,
}: {
    instances: readonly Instance[]
    /** The chosen instance id, or null for all of them. */
    value: string | null
    onChange: (next: string | null) => void
}) {
    const shared = instances.length === 1 && instances[0]?.environment === null
    if (shared) {
        return (
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground text-sm">Instance</span>
                <span className={cn(CHIP, 'border-primary bg-live-soft')}>
                    <Check aria-hidden className="size-3.5" />
                    Shared
                </span>
            </div>
        )
    }
    const options: { id: string | null; label: string }[] = [
        { id: null, label: 'All instances' },
        ...instances.map((instance) => ({
            id: instance.id,
            label: instance.environment ?? 'Shared',
        })),
    ]
    return (
        <div
            role="group"
            aria-label="Instance shown on this page"
            className="flex flex-wrap items-center gap-2"
        >
            <span className="text-muted-foreground text-sm" aria-hidden>
                Instance
            </span>
            {options.map((option) => {
                const on = option.id === value
                return (
                    <button
                        key={option.id ?? 'all'}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                            onChange(option.id)
                        }}
                        className={cn(
                            CHIP,
                            'focus-visible:ring-primary focus-visible:ring-2 focus-visible:outline-none',
                            on
                                ? 'border-primary bg-live-soft'
                                : 'border-border bg-card text-muted-foreground hover:text-foreground'
                        )}
                    >
                        {on ? <Check aria-hidden className="size-3.5" /> : null}
                        {option.label}
                    </button>
                )
            })}
        </div>
    )
}
