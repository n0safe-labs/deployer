'use client'

import { useState } from 'react'

import {
    Checkbox,
    errorMessage,
    Field,
    FormSheet,
    Select,
} from '@deployer/ui/dashboard'

import { useStartReleaseSet } from '@/domains/releases/hooks/release-set-hooks'
import {
    useProjectContext,
    useProjectEnvironments,
    useProjectGroups,
} from '@/domains/tree/hooks/use-project-groups'
import { ReleasesSetsReleaseSetId } from '@/routes'
import { usePush } from '@/routes/hooks'

/**
 * "New release set": pick a group, the services to include and the environment they all go
 * into. A form, so it is a sheet, not a modal.
 *
 * The set is created from explicit service ids: the group only narrows the list. That keeps
 * the wave plan's membership exactly what the person checked, rather than services that
 * happen to join the group before the set is read back.
 */
export function StartReleaseSetSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const pushReleaseSet = usePush(ReleasesSetsReleaseSetId)
    const projects = useProjectGroups()
    const [projectId, setProjectId] = useState('')
    const [selected, setSelected] = useState<ReadonlySet<string>>(
        () => new Set()
    )
    const [environmentId, setEnvironmentId] = useState('')

    const context = useProjectContext(projectId)
    const environmentQuery = useProjectEnvironments(projectId)
    const services = projectId === '' ? [] : context.services
    const environments = environmentQuery.items.filter(
        (environment) => environment.active
    )
    const onlyEnvironmentId =
        environments.length === 1 ? (environments[0]?.id ?? '') : ''

    const chosenEnvironment =
        environments.find((environment) => environment.id === environmentId) ??
        (onlyEnvironmentId === ''
            ? undefined
            : environments.find(
                  (environment) => environment.id === onlyEnvironmentId
              ))
    const chosenServiceIds = services
        .filter((service) => selected.has(service.id))
        .map((service) => service.id)
    const allSelected =
        services.length > 0 && chosenServiceIds.length === services.length
    const someSelected = chosenServiceIds.length > 0 && !allSelected

    function reset() {
        setProjectId('')
        setSelected(new Set())
        setEnvironmentId('')
    }

    const start = useStartReleaseSet({
        onStarted: (id) => {
            reset()
            onOpenChange(false)
            pushReleaseSet({ releaseSetId: id })
        },
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    reset()
                    start.reset()
                }
                onOpenChange(next)
            }}
            title="New release set"
            description="Releases several services into one environment, one wave at a time. Every service is deployed from the source saved on it."
            submitLabel="Start release set"
            pending={start.pending}
            submitDisabled={
                !projects.ready ||
                projectId === '' ||
                chosenServiceIds.length === 0 ||
                chosenEnvironment === undefined
            }
            onSubmit={(event) => {
                event.preventDefault()
                if (
                    projectId === '' ||
                    chosenEnvironment === undefined ||
                    chosenServiceIds.length === 0
                )
                    return
                start.mutate({
                    serviceIds: chosenServiceIds,
                    environment: chosenEnvironment.name,
                    environmentId: chosenEnvironment.id,
                })
            }}
            error={start.error ? errorMessage(start.error) : undefined}
        >
            <Field label="Group" required>
                <Select
                    value={projectId}
                    onValueChange={(next) => {
                        setProjectId(next)
                        setSelected(new Set())
                        setEnvironmentId('')
                    }}
                    options={projects.items
                        .filter((project) => !project.archived)
                        .map((project) => ({
                            value: project.id,
                            label: project.name,
                        }))}
                    placeholder={
                        !projects.ready ? 'Loading groups…' : 'Choose a group'
                    }
                />
            </Field>

            {projectId === '' ? (
                <p className="text-muted-foreground text-sm">
                    Choose a group first: its services and environments follow.
                </p>
            ) : (
                <>
                    <Field
                        label="Services"
                        group
                        hint={
                            services.length === 0
                                ? 'This group has no service yet. Add one from the group page.'
                                : `Choose at least one. ${String(chosenServiceIds.length)} of ${String(services.length)} chosen; only the checked services join the set.`
                        }
                    >
                        {services.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No services to choose from.
                            </p>
                        ) : (
                            <div className="border-border max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3">
                                <Checkbox
                                    checked={
                                        allSelected
                                            ? true
                                            : someSelected
                                              ? 'indeterminate'
                                              : false
                                    }
                                    onCheckedChange={(next) => {
                                        setSelected(
                                            next
                                                ? new Set(
                                                      services.map(
                                                          (service) =>
                                                              service.id
                                                      )
                                                  )
                                                : new Set()
                                        )
                                    }}
                                    label="Every service"
                                />
                                <div className="border-border space-y-2 border-t pt-2">
                                    {services.map((service) => (
                                        <Checkbox
                                            key={service.id}
                                            checked={selected.has(service.id)}
                                            onCheckedChange={(next) => {
                                                setSelected((current) => {
                                                    const copy = new Set(
                                                        current
                                                    )
                                                    if (next)
                                                        copy.add(service.id)
                                                    else copy.delete(service.id)
                                                    return copy
                                                })
                                            }}
                                            label={service.name}
                                        />
                                    ))}
                                </div>
                            </div>
                        )}
                    </Field>

                    <Field
                        label="Environment"
                        required
                        hint={
                            environments.length === 0 &&
                            !environmentQuery.pending
                                ? "No active environment is available to choose. Declare one in the group's environments, or reload the sheet if this keeps happening."
                                : 'Every chosen service is released into this environment.'
                        }
                    >
                        <Select
                            value={chosenEnvironment?.id ?? onlyEnvironmentId}
                            onValueChange={setEnvironmentId}
                            disabled={environments.length === 0}
                            options={environments.map((environment) => ({
                                value: environment.id,
                                label: environment.name,
                                ...(environment.requireApproval
                                    ? {
                                          description:
                                              'Needs approval before it goes live',
                                      }
                                    : {}),
                            }))}
                            placeholder={
                                environmentQuery.pending
                                    ? 'Loading environments…'
                                    : 'Choose an environment'
                            }
                        />
                    </Field>
                </>
            )}
        </FormSheet>
    )
}
