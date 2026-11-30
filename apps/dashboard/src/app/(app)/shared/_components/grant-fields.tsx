'use client'

import { grantWarning, GRANT_SCOPES, type GrantScope, type SharedBacking } from '@/domains/topology/shared'

import { Checkbox, Field, InlineAlert, RadioGroup } from '@deployer/ui/dashboard'

export interface ProjectOption {
    id: string
    name: string
}

/** Which projects, and for which environments: the two inputs every grant needs. */
export function GrantFields({
    projects,
    selected,
    onSelectedChange,
    scope,
    onScopeChange,
    backing,
    projectsError,
}: {
    projects: readonly ProjectOption[]
    selected: ReadonlySet<string>
    onSelectedChange: (next: Set<string>) => void
    scope: GrantScope
    onScopeChange: (scope: GrantScope) => void
    backing: SharedBacking
    projectsError?: string
}) {
    const warning = selected.size > 0 ? grantWarning(backing, scope) : null
    return (
        <>
            <Field
                label="Projects that may consume it"
                group
                {...(projectsError === undefined ? {} : { error: projectsError })}
            >
                {projects.length === 0 ? (
                    <p className="text-muted-foreground text-sm">No project to choose from yet.</p>
                ) : (
                    <div className="border-border max-h-56 space-y-2 overflow-y-auto rounded-lg border p-3">
                        {projects.map((project) => (
                            <Checkbox
                                key={project.id}
                                label={project.name}
                                checked={selected.has(project.id)}
                                onCheckedChange={(checked) => {
                                    const next = new Set(selected)
                                    if (checked) next.add(project.id)
                                    else next.delete(project.id)
                                    onSelectedChange(next)
                                }}
                            />
                        ))}
                    </div>
                )}
            </Field>
            <Field label="Environments they may connect from" group>
                <RadioGroup
                    value={scope}
                    onValueChange={(value) => {
                        onScopeChange(value as GrantScope)
                    }}
                    options={GRANT_SCOPES.map((item) => ({ value: item.value, label: item.label, description: item.hint }))}
                />
            </Field>
            {warning ? (
                <InlineAlert tone="warn" title="Check this grant">
                    {warning}
                </InlineAlert>
            ) : null}
        </>
    )
}
