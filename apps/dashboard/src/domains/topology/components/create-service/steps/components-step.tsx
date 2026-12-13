'use client'

import { useState } from 'react'

import { InlineAlert, SegmentedControl, Select } from '@deployer/ui/dashboard'

import { needsBuild, type SourceConnection } from '@/domains/source/model'

import {
    freshName,
    newDraft,
    proposeLinks,
    renameInLinks,
    withComposite,
    type ComponentDraft,
    type LinkDraft,
} from '../../../create/create-draft'
import { PRIMITIVES } from '../../../core/types'

import { BuilderChoice } from '../builder-choice'
import { ComponentForm } from '../component-form'

import type { ReachChoice } from '../ports-editor'

/**
 * The components of the service: one form each, and a way to add or remove them. A single
 * component is just "the service"; the second one makes it a stack, so ports are re-scoped and the
 * wires between components are proposed again.
 */
export function ComponentsStep({
    drafts,
    links,
    onChange,
    connections,
    services,
    choices,
    problems,
    environments = [],
    serviceName = '',
    groupName = '',
}: {
    drafts: readonly ComponentDraft[]
    links: readonly LinkDraft[]
    onChange: (drafts: ComponentDraft[], links: LinkDraft[]) => void
    connections: readonly SourceConnection[]
    services: readonly { id: string; name: string }[]
    choices: readonly ReachChoice[]
    problems: readonly string[]
    environments?: readonly string[]
    serviceName?: string
    groupName?: string
}) {
    const [activeKey, setActiveKey] = useState<string | null>(null)
    const active = drafts.find((entry) => entry.key === activeKey) ?? drafts[0]
    const composite = drafts.length > 1

    const replace = (next: ComponentDraft) => {
        onChange(
            drafts.map((entry) => (entry.key === next.key ? next : entry)),
            [...links]
        )
    }

    const add = (value: string) => {
        const primitive = PRIMITIVES.find(
            (entry) => entry.value === value
        )?.value
        if (primitive === undefined) return
        let base: ComponentDraft[] = [...drafts]
        let wires: LinkDraft[] = [...links]
        const first = base[0]
        if (base.length === 1 && first?.name === 'main') {
            const renamed = freshName(first.primitive, [])
            base = [{ ...first, name: renamed }]
            wires = renameInLinks(wires, 'main', renamed)
        }
        const name = freshName(
            primitive,
            base.map((entry) => entry.name)
        )
        const created = newDraft(primitive, name, true)
        const next = [
            ...base.map((entry) => withComposite(entry, true)),
            created,
        ]
        onChange(next, proposeLinks(next, wires))
        setActiveKey(created.key)
    }

    const remove = (key: string) => {
        const rest = drafts
            .filter((entry) => entry.key !== key)
            .map((entry) => withComposite(entry, drafts.length - 1 > 1))
        onChange(rest, proposeLinks(rest, links))
        setActiveKey(null)
    }

    const rename = (draft: ComponentDraft, name: string) => {
        const next = drafts.map((entry) =>
            entry.key === draft.key ? { ...entry, name } : entry
        )
        onChange(next, renameInLinks(links, draft.name, name))
    }

    return (
        <div className="space-y-5">
            {problems.length > 0 ? (
                <InlineAlert tone="warn" title="Fix these before you continue">
                    <ul className="list-disc space-y-1 pl-5">
                        {problems.map((problem) => (
                            <li key={problem}>{problem}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}

            <div className="flex flex-wrap items-end justify-between gap-3">
                {composite ? (
                    <SegmentedControl
                        aria-label="Component to edit"
                        value={active?.key ?? ''}
                        onValueChange={setActiveKey}
                        options={drafts.map((entry) => ({
                            value: entry.key,
                            label: entry.name === '' ? 'Unnamed' : entry.name,
                        }))}
                    />
                ) : (
                    <p className="text-muted-foreground text-sm">
                        This service has one component. Add more to make it a
                        stack.
                    </p>
                )}
                <Select
                    aria-label="Add a component"
                    value={undefined}
                    placeholder="Add a component…"
                    className="w-full sm:w-56"
                    onValueChange={add}
                    options={PRIMITIVES.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                        description: entry.hint,
                    }))}
                />
            </div>

            {active === undefined ||
            active.key !== drafts[0]?.key ||
            !needsBuild(active.source) ? null : (
                <BuilderChoice draft={active} onChange={replace} />
            )}

            {active === undefined ? null : (
                <ComponentForm
                    key={active.key}
                    draft={active}
                    composite={composite}
                    connections={connections}
                    services={services}
                    choices={choices}
                    environments={environments}
                    serviceName={serviceName}
                    groupName={groupName}
                    onChange={replace}
                    onRename={(name) => {
                        rename(active, name)
                    }}
                    onRemove={
                        composite
                            ? () => {
                                  remove(active.key)
                              }
                            : null
                    }
                />
            )}
        </div>
    )
}
