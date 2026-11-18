'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { AUTH_AUDIT_ACTIONS } from '@deployer/auth/audit'

import { SavedViewPicker } from '@/components/dashboard/filters/SavedViewPicker'
import { FormField } from '@/components/forms'

import type { ViewRegistry } from '@/lib/query'

/** The four free-text facets of the toolbar; the date range is separate. */
export interface AuditToolbarDraft {
    q: string
    action: string
    actorId: string
    targetId: string
}

/**
 * A date input accepts `YYYY-MM-DD` only. A saved view may carry an instant
 * (`last-24h`), which the ledger applies but the field cannot print — the
 * picker names that view instead of an invalid value.
 */
function dayValue(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''
}

/**
 * The audit toolbar. Every field writes the URL (debounced by the view), so a
 * triage view is linkable and Back restores it (wave-4 03 D1/D14).
 *
 * `Action` is exact-match and suggests the auth vocabulary; platform actions
 * (`deployment-failed`, `node-down`, …) are accepted too but are not exported
 * by a shared package yet, so they are not in the datalist.
 */
export function AuditToolbar({
    draft,
    onDraftChange,
    from,
    to,
    onRangeChange,
    active,
    onClear,
    views,
    view,
    onViewChange,
}: {
    draft: AuditToolbarDraft
    onDraftChange: (patch: Partial<AuditToolbarDraft>) => void
    from: string
    to: string
    onRangeChange: (patch: { from?: string; to?: string }) => void
    active: boolean
    onClear: () => void
    views: ViewRegistry
    view: string
    onViewChange: (slug: string) => void
}) {
    return (
        <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-56 flex-[2]">
                <FormField
                    label="Search"
                    hint="Matches action, actor or target."
                >
                    <Input
                        value={draft.q}
                        placeholder="role-change, 8c2f…"
                        onChange={(event) => {
                            onDraftChange({ q: event.target.value })
                        }}
                    />
                </FormField>
            </div>
            <div className="min-w-48 flex-1">
                <FormField label="Action" hint="Exact action name.">
                    <Input
                        list="audit-actions"
                        value={draft.action}
                        placeholder="role-change"
                        onChange={(event) => {
                            onDraftChange({ action: event.target.value })
                        }}
                    />
                </FormField>
                <datalist id="audit-actions">
                    {AUTH_AUDIT_ACTIONS.map((name) => (
                        <option key={name} value={name} />
                    ))}
                </datalist>
            </div>
            <div className="min-w-44 flex-1">
                <FormField
                    label="Actor id"
                    hint="Exact id; click an actor in the table to fill this."
                >
                    <Input
                        value={draft.actorId}
                        placeholder="7f1c2f8e-…"
                        onChange={(event) => {
                            onDraftChange({ actorId: event.target.value })
                        }}
                    />
                </FormField>
            </div>
            <div className="min-w-44 flex-1">
                <FormField label="Target id" hint="Exact id, target of the event.">
                    <Input
                        value={draft.targetId}
                        placeholder="8c2a41d0-…"
                        onChange={(event) => {
                            onDraftChange({ targetId: event.target.value })
                        }}
                    />
                </FormField>
            </div>
            <div className="w-40">
                <FormField label="From" hint="Inclusive, UTC day.">
                    <Input
                        type="date"
                        value={dayValue(from)}
                        onChange={(event) => {
                            onRangeChange({ from: event.target.value })
                        }}
                    />
                </FormField>
            </div>
            <div className="w-40">
                <FormField label="To" hint="Inclusive, UTC day.">
                    <Input
                        type="date"
                        value={dayValue(to)}
                        onChange={(event) => {
                            onRangeChange({ to: event.target.value })
                        }}
                    />
                </FormField>
            </div>
            <SavedViewPicker
                registry={views}
                value={view}
                onChange={onViewChange}
            />
            {active ? (
                <Button
                    variant="ghost"
                    className="h-9"
                    onClick={onClear}
                >
                    Clear filters
                </Button>
            ) : null}
        </div>
    )
}
