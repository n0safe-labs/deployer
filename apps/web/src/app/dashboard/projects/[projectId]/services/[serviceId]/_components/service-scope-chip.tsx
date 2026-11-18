'use client'

import { Check, ChevronDown, Globe } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

/**
 * The workspace's scope statement — one chip, not a page-level select.
 *
 * The value lives in `?env=` (see `useServiceEnv`), so Overview and Logs narrow
 * to the same environment. It renders only on the tabs that read it; a scope
 * control on a tab that ignores it is the defect this replaces. Only the
 * environments the service is linked to are offered, plus `All environments`
 * (the same state as `?env=all`).
 */
export function ServiceScopeChip({
    environments,
    value,
    onChange,
}: {
    environments: readonly string[]
    value: string
    onChange: (environment: string) => void
}) {
    const current = value === 'all' ? 'All environments' : value
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    size="sm"
                    variant="outline"
                    className="text-muted-foreground gap-1.5"
                    aria-label={`Scope: ${current}. Change the environment scope`}
                >
                    <Globe className="size-3.5" aria-hidden />
                    <span>
                        Scope: <span className="text-foreground">{current}</span>
                    </span>
                    <ChevronDown className="size-3" aria-hidden />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>Environment scope</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <ScopeItem
                    label="All environments"
                    selected={value === 'all'}
                    onSelect={() => {
                        onChange('all')
                    }}
                />
                {environments.map((environment) => (
                    <ScopeItem
                        key={environment}
                        label={environment}
                        selected={value === environment}
                        onSelect={() => {
                            onChange(environment)
                        }}
                    />
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

function ScopeItem({
    label,
    selected,
    onSelect,
}: {
    label: string
    selected: boolean
    onSelect: () => void
}) {
    return (
        <DropdownMenuItem onSelect={onSelect} className="capitalize">
            <Check
                className={selected ? 'mr-2 size-3.5' : 'mr-2 size-3.5 opacity-0'}
                aria-hidden
            />
            {label}
        </DropdownMenuItem>
    )
}
