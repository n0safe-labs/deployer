'use client'

import { useEffect, useState, type SyntheticEvent } from 'react'

import { FormSheet, InlineAlert } from '@deployer/ui/dashboard'

import { PROFILES } from '@/domains/topology/core/primitive-profile'
import { setComponentRunner } from '@/domains/topology/core/state'
import { useProjectTopology } from '@/domains/topology/core/store'
import { primitiveInfo } from '@/domains/topology/core/types'

import {
    defaultRunner,
    normalizeRunner,
    runnerProblems,
    type RunnerDecl,
} from '../models/runner'

import { RunnerEditor } from './runner-editor'

/**
 * Change how one component is executed: its kind, command, health probe, volumes, limits, how it
 * is stopped. A component created before runners existed starts from the defaults of its primitive.
 */
export function ChangeRunnerSheet({
    projectId,
    serviceId,
    componentId,
    open,
    onOpenChange,
}: {
    projectId: string
    serviceId: string
    componentId: string
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const topology = useProjectTopology(projectId)
    const component = topology.state.services
        .find((entry) => entry.serviceId === serviceId)
        ?.components.find((entry) => entry.id === componentId)
    const initial = (): RunnerDecl => {
        if (component === undefined)
            return defaultRunner({
                processType: 'web',
                stateful: false,
                scalesToZero: false,
                staticSite: false,
                healthPath: '',
            })
        const info = primitiveInfo(component.primitive)
        const fallback = defaultRunner({
            processType: info.processType,
            stateful: info.stateful,
            scalesToZero: component.primitive === 'function',
            staticSite: component.primitive === 'static-site',
            healthPath: PROFILES[component.primitive].health?.default ?? '',
        })
        return normalizeRunner(component.runner, fallback)
    }
    const [runner, setRunner] = useState<RunnerDecl>(initial)
    const [problems, setProblems] = useState<string[]>([])

    useEffect(() => {
        if (!open) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the editor resets from the component when the sheet opens
        setRunner(initial())
        setProblems([])
        // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open or component change only
    }, [open, componentId])

    if (component === undefined) return null
    const profile = PROFILES[component.primitive]

    function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const found = runnerProblems(
            runner,
            `“${component?.name ?? 'The component'}”`
        )
        setProblems(found)
        if (found.length > 0) return
        topology.apply((state) =>
            setComponentRunner(state, serviceId, componentId, runner)
        )
        onOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title={`How ${component.name} runs`}
            description="Command, health check, volumes, limits and how it is stopped. A release applies what you set here."
            submitLabel="Save runner"
            size="lg"
            onSubmit={submit}
        >
            {problems.length > 0 ? (
                <InlineAlert
                    tone="danger"
                    title={
                        problems.length === 1
                            ? 'One thing to fix'
                            : `${String(problems.length)} things to fix`
                    }
                >
                    <ul className="list-disc space-y-1 pl-4">
                        {problems.map((problem) => (
                            <li key={problem}>{problem}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}
            <RunnerEditor
                runner={runner}
                onChange={setRunner}
                commandHint={
                    profile.command?.hint ??
                    'Replaces the command the image defines. Empty keeps it.'
                }
                commandPlaceholder={profile.command?.placeholder ?? ''}
            />
            <InlineAlert tone="info">
                Saved to the project’s topology in this browser. The project API
                does not hold runner settings yet.
            </InlineAlert>
        </FormSheet>
    )
}
