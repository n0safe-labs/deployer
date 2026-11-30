'use client'

import { useState } from 'react'

import { useMockMutation } from '@/mocks/use-mock'
import { grantAccess } from '@/domains/topology/shared-store'
import type { GrantScope, SharedService } from '@/domains/topology/shared'

import { FormSheet } from '@deployer/ui/dashboard'

import { GrantFields, type ProjectOption } from './grant-fields'

/** Grant projects access to a shared service, per environment kind. Replaces a project's earlier grant. */
export function GrantSheet({
    service,
    projects,
    onClose,
}: {
    service: SharedService
    projects: readonly ProjectOption[]
    onClose: () => void
}) {
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [scope, setScope] = useState<GrantScope>(service.backing === 'production' ? 'production' : 'non-production')
    const [error, setError] = useState<string | undefined>(undefined)

    const grant = useMockMutation<{ projects: ProjectOption[]; scope: GrantScope }>({
        label: 'Grant access',
        success: (_, variables) =>
            `${String(variables.projects.length)} ${variables.projects.length === 1 ? 'project' : 'projects'} can now use ${service.name}`,
        run: (variables) => {
            grantAccess(service.id, variables.projects, variables.scope)
        },
        onSuccess: onClose,
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`Grant access to ${service.name}`}
            description="A grant lets a project’s services connect to this one. It does not connect anything by itself."
            submitLabel="Grant access"
            pending={grant.pending}
            onSubmit={(event) => {
                event.preventDefault()
                const chosen = projects.filter((project) => selected.has(project.id))
                if (chosen.length === 0) {
                    setError('Choose at least one project.')
                    return
                }
                setError(undefined)
                grant.mutate({ projects: chosen, scope })
            }}
        >
            <GrantFields
                projects={projects}
                selected={selected}
                onSelectedChange={(next) => {
                    setSelected(next)
                    setError(undefined)
                }}
                scope={scope}
                onScopeChange={setScope}
                backing={service.backing}
                {...(error === undefined ? {} : { projectsError: error })}
            />
        </FormSheet>
    )
}
