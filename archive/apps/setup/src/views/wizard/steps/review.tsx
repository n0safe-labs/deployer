'use client'

import { TriangleAlert } from 'lucide-react'

import { Heading } from '../ui'
import { sentence } from '../validation'

import type { Draft, StepId } from '../machine'

interface Props {
    draft: Draft
    blockers: readonly string[]
    onEdit: (step: StepId) => void
}

interface Row {
    label: string
    value: string
    step: StepId
}

const POLICY: Record<Draft['policy'], string> = {
    auto: 'Manager and worker',
    manager: 'Dedicated manager',
    worker: 'Worker',
}

/** Host and database name only: never print a connection string's credentials. */
function describeDatabase(draft: Draft): string {
    if (draft.database.mode === 'managed') return 'Managed PostgreSQL'
    try {
        const url = new URL(draft.database.url.trim())
        return `${url.host}${url.pathname}`
    } catch {
        return 'Existing PostgreSQL'
    }
}

function rowsFor(draft: Draft): Row[] {
    if (draft.mode === 'remote') {
        return [
            { label: 'Path', value: 'Join an existing cluster', step: 'start' },
            { label: 'Join token', value: 'Provided', step: 'token' },
            { label: 'Role', value: POLICY[draft.policy], step: 'role' },
        ]
    }
    return [
        { label: 'Path', value: 'Start a new platform', step: 'start' },
        { label: 'Role', value: POLICY[draft.policy], step: 'cluster' },
        { label: 'Database', value: describeDatabase(draft), step: 'database' },
        {
            label: 'Dashboard',
            value: draft.dashboard === 'managed' ? 'Included' : 'API only',
            step: 'dashboard',
        },
        { label: 'Admin', value: draft.account.username.trim(), step: 'account' },
        { label: 'Email', value: draft.account.email.trim(), step: 'account' },
        { label: 'Password', value: '••••••••', step: 'account' },
    ]
}

function nextSteps(draft: Draft): string[] {
    return draft.mode === 'remote'
        ? [
              'This node authenticates with the join token and enters the cluster.',
              'It takes the role you chose and syncs the shared identity.',
          ]
        : [
              draft.database.mode === 'managed'
                  ? 'A managed PostgreSQL database is created on this machine.'
                  : 'Your PostgreSQL database is checked and initialised.',
              'The admin account is created and this node founds the cluster.',
          ]
}

export function ReviewStep({ draft, blockers, onEdit }: Props) {
    const blocked = blockers.length > 0
    return (
        <div className="flex flex-col gap-6">
            <Heading
                eyebrow="Last step"
                title="Review and start"
                description="Nothing has changed yet. Check your choices, then start the installation."
            />
            {blocked ? (
                <div
                    role="alert"
                    className="border-destructive/30 bg-destructive/[0.05] flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm"
                >
                    <TriangleAlert className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>
                        Something required is missing:{' '}
                        <span className="font-medium">{sentence(blockers)}</span>. Use
                        &ldquo;Change&rdquo; to add it.
                    </span>
                </div>
            ) : null}
            <dl className="border-border divide-border divide-y rounded-xl border">
                {rowsFor(draft).map((row) => (
                    <div key={row.label} className="flex items-center gap-4 px-4 py-3 text-sm">
                        <dt className="text-muted-foreground w-24 shrink-0">{row.label}</dt>
                        <dd className="min-w-0 flex-1 truncate font-medium" title={row.value}>
                            {row.value || '—'}
                        </dd>
                        <button
                            type="button"
                            onClick={() => {
                                onEdit(row.step)
                            }}
                            aria-label={`Change ${row.label}`}
                            className="text-primary focus-visible:ring-ring shrink-0 rounded text-xs font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                        >
                            Change
                        </button>
                    </div>
                ))}
            </dl>
            <div className="flex flex-col gap-2">
                <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    What happens next
                </h3>
                <ol className="text-muted-foreground flex list-decimal flex-col gap-1 pl-5 text-sm">
                    {nextSteps(draft).map((item) => (
                        <li key={item}>{item}</li>
                    ))}
                    <li>Progress is shown live. You can safely reload this page.</li>
                </ol>
            </div>
        </div>
    )
}
