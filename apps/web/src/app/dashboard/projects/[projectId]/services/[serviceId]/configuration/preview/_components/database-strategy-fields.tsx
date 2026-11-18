'use client'

import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

/** Mirrors `previewDatabaseStrategySchema` (contracts-entities). */
export type DatabaseMode = 'staging' | 'empty' | 'seeded'
export type SeedKind = 'schema' | 'backup'

/**
 * How a preview dependency's database is provisioned. The backend plans
 * `staging` → reuse, `empty` → create, `seeded` → schema or latest backup
 * (a specific `backupId` is ignored by the planner, so it is not offered).
 */
export function DatabaseStrategyFields({
    idPrefix,
    mode,
    seedKind,
    onModeChange,
    onSeedKindChange,
}: {
    idPrefix: string
    mode: DatabaseMode
    seedKind: SeedKind
    onModeChange: (mode: DatabaseMode) => void
    onSeedKindChange: (seedKind: SeedKind) => void
}) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Select
                value={mode}
                onValueChange={(v) => {
                    onModeChange(v as DatabaseMode)
                }}
            >
                <SelectTrigger
                    id={`${idPrefix}-database`}
                    className="h-8 w-48"
                    aria-label="Database strategy"
                >
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="staging">
                        database: reuse staging
                    </SelectItem>
                    <SelectItem value="empty">
                        database: create empty
                    </SelectItem>
                    <SelectItem value="seeded">
                        database: create seeded
                    </SelectItem>
                </SelectContent>
            </Select>
            {mode === 'seeded' ? (
                <Select
                    value={seedKind}
                    onValueChange={(v) => {
                        onSeedKindChange(v as SeedKind)
                    }}
                >
                    <SelectTrigger
                        id={`${idPrefix}-seed`}
                        className="h-8 w-44"
                        aria-label="Seed source"
                    >
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="schema">from schema</SelectItem>
                        <SelectItem value="backup">
                            from latest backup
                        </SelectItem>
                    </SelectContent>
                </Select>
            ) : null}
        </div>
    )
}
