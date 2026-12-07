'use client'

import { Circle } from 'lucide-react'

import { DataTable, type DataTableColumn } from '@deployer/ui/dashboard'

import { envScopable, scopeOf, type Lens } from './lens-model'
import { useSettingEditor } from './use-setting-editor'
import { ValueEditor } from './value-editor'

import type { SchemaEditorContext } from './types'
import type { SettingSpec } from '../../schema/types'

interface Column {
    id: string
    label: string
    lens: Lens
}

/** Everywhere, then each tier this node has. Named environments get their own column when settings can be scoped by name. */
function columnsOf(ctx: SchemaEditorContext): Column[] {
    const columns: Column[] = [
        { id: 'all', label: 'Everywhere', lens: { type: 'all' } },
    ]
    for (const tier of ['production', 'other'] as const) {
        if (ctx.lensChoices.some((choice) => choice.id === tier))
            columns.push({
                id: tier,
                label: tier === 'production' ? 'Production' : 'Other',
                lens: { type: 'tier', tier },
            })
    }
    return columns
}

/** One editable cell: the value that applies there, with a dot when this node sets it for that column. */
function EnvCell({
    ctx,
    spec,
    column,
}: {
    ctx: SchemaEditorContext
    spec: SettingSpec
    column: Column
}) {
    const scope = scopeOf(column.lens, ctx.state, ctx.nodeId)
    // A setting that cannot differ by environment is only editable in the Everywhere column.
    const frozen = column.lens.type !== 'all' && !envScopable(spec)
    const cellCtx: SchemaEditorContext = frozen
        ? { ...ctx, readOnly: true }
        : ctx
    const editor = useSettingEditor(cellCtx, spec, scope)
    const setHere = editor.own !== undefined
    return (
        <span className="flex items-center gap-2">
            {setHere ? (
                <>
                    <Circle
                        aria-hidden
                        className="text-live size-3 shrink-0 fill-current"
                    />
                    <span className="sr-only">Set here. </span>
                </>
            ) : null}
            <ValueEditor
                spec={spec}
                editor={editor}
                schemaCtx={ctx.schemaCtx}
                scopeText={
                    column.label === 'Everywhere'
                        ? 'Everywhere'
                        : `${column.label} environments`
                }
                className="sm:min-w-24"
            />
            {editor.confirmNode}
        </span>
    )
}

/**
 * The page as a table: one row per setting, one column for Everywhere and one for each tier. Every
 * cell is the value that applies there and opens the same editor as the list. Not a separate mode of
 * the page: it is the second half of the "List | By environment" toggle.
 */
export function ByEnvironment({
    ctx,
    specs,
    caption,
}: {
    ctx: SchemaEditorContext
    specs: readonly SettingSpec[]
    caption: string
}) {
    const columns = columnsOf(ctx)
    const table: DataTableColumn<SettingSpec>[] = [
        {
            id: 'setting',
            header: 'Setting',
            primary: true,
            cell: (spec) => spec.label,
        },
        ...columns.map((column) => ({
            id: column.id,
            header: column.label,
            cell: (spec: SettingSpec) => (
                <EnvCell ctx={ctx} spec={spec} column={column} />
            ),
        })),
    ]
    return (
        <DataTable
            caption={`${caption}: values by environment`}
            rows={specs}
            getRowId={(spec) => spec.key}
            columns={table}
            maxHeight="none"
            minWidth={560}
        />
    )
}
