'use client'

import { Plus } from 'lucide-react'

import { Button, EmptyState, Panel } from '@deployer/ui/dashboard'

import { describePolicy, stanceSentence } from '../../network/network'
import { ancestorChain, groupById } from '../../core/path'
import { removePolicy } from '../../core/state'
import { useTree } from '../../core/store'

import { PolicyBuilder } from './policy-builder'
import { DecisionLegend, PolicyCard } from './policy-card'

import type { NetworkPolicy } from '../../core/types'

const SECTIONS = [
    {
        effect: 'deny',
        title: 'Deny rules',
        note: 'Checked first. A match blocks the call.',
    },
    {
        effect: 'allow',
        title: 'Allow rules',
        note: 'Checked after exposure. A match lets the call through.',
    },
] as const

/**
 * The rules of a group: who may call whom, on top of what ports and bindings already allow. They are
 * listed in the order the platform checks them (deny first, then allow); rules from groups above
 * show read only. This panel edits the declarations, the runtime does the enforcing.
 */
export function PoliciesPanel({
    groupId,
    readOnly = false,
}: {
    groupId: string
    readOnly?: boolean
}) {
    const { state, apply } = useTree()
    const above = new Set(
        ancestorChain(state, groupId)
            .filter((group) => group.id !== groupId)
            .map((group) => group.id)
    )
    const here = state.policies.filter((policy) => policy.groupId === groupId)
    const inherited = state.policies.filter((policy) =>
        above.has(policy.groupId)
    )
    const total = here.length + inherited.length
    const builderId = `policy-builder-${groupId}`

    function remove(policy: NetworkPolicy) {
        apply(
            (current) => removePolicy(current, policy.id),
            `Removed rule: ${describePolicy(state, policy)}`
        )
    }

    function focusBuilder() {
        const form = document.getElementById(builderId)
        form?.scrollIntoView({ block: 'center' })
        form?.querySelector('button')?.focus()
    }

    return (
        <Panel
            title="Network rules"
            meta={total === 0 ? undefined : String(total)}
            description="Who may call whom in this group, on top of what ports and bindings already allow."
        >
            <DecisionLegend />
            {total === 0 ? (
                <EmptyState
                    title="Nothing is blocked or allowed by rule yet"
                    hint={`The boundary decides: ${stanceSentence(state, groupId)}`}
                    action={
                        readOnly ? undefined : (
                            <Button
                                variant="primary"
                                iconStart={<Plus aria-hidden />}
                                onClick={focusBuilder}
                            >
                                Add a rule
                            </Button>
                        )
                    }
                />
            ) : (
                <div>
                    {SECTIONS.map((section) => {
                        const fromAbove = inherited.filter(
                            (policy) => policy.effect === section.effect
                        )
                        const own = here.filter(
                            (policy) => policy.effect === section.effect
                        )
                        if (fromAbove.length + own.length === 0) return null
                        return (
                            <section
                                key={section.effect}
                                aria-label={section.title}
                            >
                                <div className="flex flex-wrap items-baseline gap-x-3 px-4 pt-3">
                                    <h3 className="text-sm font-medium">
                                        {section.title}
                                    </h3>
                                    <p className="text-muted-foreground text-xs">
                                        {section.note}
                                    </p>
                                </div>
                                <ul className="divide-border divide-y">
                                    {fromAbove.map((policy) => (
                                        <PolicyCard
                                            key={policy.id}
                                            state={state}
                                            policy={policy}
                                            inheritedFrom={
                                                groupById(state, policy.groupId)
                                                    ?.name ?? 'a group above'
                                            }
                                        />
                                    ))}
                                    {own.map((policy) => (
                                        <PolicyCard
                                            key={policy.id}
                                            state={state}
                                            policy={policy}
                                            onRemove={
                                                readOnly
                                                    ? undefined
                                                    : () => {
                                                          remove(policy)
                                                      }
                                            }
                                        />
                                    ))}
                                </ul>
                            </section>
                        )
                    })}
                    <p className="text-muted-foreground border-border border-t px-4 py-3 text-sm">{`When no rule decides, the boundary does: ${stanceSentence(state, groupId)}`}</p>
                </div>
            )}
            {readOnly ? null : (
                <div className="border-border space-y-3 border-t p-4">
                    <h3 className="text-sm font-medium">Add a rule</h3>
                    <PolicyBuilder id={builderId} groupId={groupId} />
                </div>
            )}
        </Panel>
    )
}
