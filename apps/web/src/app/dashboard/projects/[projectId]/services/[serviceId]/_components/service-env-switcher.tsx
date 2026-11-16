'use client'

import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

/**
 * Service environment switcher.
 *
 * The value lives in `?env=` (see `useServiceEnv`), so every tab that reads the
 * URL narrows to the same environment. Only environments the service is enabled
 * in are offered; `all` stays available because tabs such as Logs are not
 * environment-scoped.
 */
export function ServiceEnvSwitcher({
    environments,
    value,
    onChange,
}: {
    environments: readonly string[]
    value: string
    onChange: (environment: string) => void
}) {
    return (
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger
                aria-label="Environment"
                title="Filters the service tabs that are environment-scoped"
                className="h-8 w-44"
            >
                <SelectValue placeholder="All environments" />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="all">All environments</SelectItem>
                {environments.map((environment) => (
                    <SelectItem key={environment} value={environment}>
                        {environment}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}
