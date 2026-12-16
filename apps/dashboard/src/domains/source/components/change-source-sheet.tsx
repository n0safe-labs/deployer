'use client'

import { useEffect, useState, type SyntheticEvent } from 'react'

import { FormSheet, InlineAlert } from '@deployer/ui/dashboard'

import { setComponentSource } from '@/domains/topology/core/state'
import { useProjectTopology } from '@/domains/topology/core/store'

import { useSourceConnections } from '../hooks'
import {
    buildProblems,
    normalizeBuild,
    emptySource,
    sourceProblems,
    type BuildDecl,
    type SourceDecl,
} from '../model'

import { BuildEditor } from './build-editor'
import { PipelineStrip } from './pipeline-strip'
import { SourceEditor } from './source-editor'

/**
 * Move one component to another provider, or change its reference, trigger or builder.
 *
 * The source and the build are edited together because changing the provider changes whether a
 * builder applies at all: moving a web app from a repository to a published image removes its
 * build; moving a database image to a repository adds one. They are still two declarations, and
 * the pipeline strip shows both.
 */
export function ChangeSourceSheet({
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
    const { connections } = useSourceConnections()
    const service = topology.state.services.find(
        (entry) => entry.serviceId === serviceId
    )
    const component = service?.components.find(
        (entry) => entry.id === componentId
    )
    const [source, setSource] = useState<SourceDecl>(
        () => component?.source ?? emptySource('github')
    )
    const [build, setBuild] = useState<BuildDecl>(() =>
        normalizeBuild(component?.build)
    )
    const [problems, setProblems] = useState<string[]>([])

    // Start from what the component has each time the sheet opens, or when another component is picked.
    useEffect(() => {
        if (!open) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the editor resets from the component when the sheet opens
        setSource(component?.source ?? emptySource('github'))
        setBuild(normalizeBuild(component?.build))
        setProblems([])
        // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open or component change only
    }, [open, componentId])

    if (service === undefined || component === undefined) return null
    const services = topology.state.services
        .filter((entry) => entry.serviceId !== serviceId)
        .map((entry) => ({ id: entry.serviceId, name: entry.name }))

    function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const found = [
            ...sourceProblems(
                source,
                connections,
                `“${component?.name ?? 'The component'}”`
            ),
            ...buildProblems(
                build,
                source,
                `“${component?.name ?? 'The component'}”`
            ),
        ]
        setProblems(found)
        if (found.length > 0) return
        topology.apply((state) =>
            setComponentSource(state, serviceId, componentId, source, build)
        )
        onOpenChange(false)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title={`Change the source of ${component.name}`}
            description="Where it comes from and how it is built. Existing releases keep running; the next release uses what you set here."
            submitLabel="Save source"
            size="lg"
            onSubmit={submit}
        >
            <PipelineStrip
                source={source}
                build={build}
                runs={`${String(component.placement.replicas)} ${component.placement.replicas === 1 ? 'copy' : 'copies'}`}
            />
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
            <SourceEditor
                source={source}
                onChange={setSource}
                connections={connections}
                services={services}
            />
            <h3 className="pt-2 text-base font-medium">How it is built</h3>
            <BuildEditor
                build={build}
                source={source}
                onChange={setBuild}
                connections={connections}
            />
            <InlineAlert tone="info">
                Saved to the project’s topology in this tab. The project API
                still holds one git or image source per service.
            </InlineAlert>
        </FormSheet>
    )
}
