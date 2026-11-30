'use client'

import { Disclosure, InlineAlert } from '@deployer/ui/dashboard'

import { policyProblems } from '../resolve'

import { DependenciesEditor } from './dependencies-editor'
import { BaselineEditor, InstanceEditor } from './instance-baseline-editor'
import { GroupingEditor, LifecycleEditor, NotifyEditor, SafetyEditor, TrafficEditor } from './runtime-editors'
import { TriggerEditor } from './trigger-editor'

import type { PolicyUpdater } from './fields'
import type { PreviewPolicy, PreviewState, ServiceRef } from '../types'

/**
 * "How I behave when I am previewed", grouped in sections. Each section says in its header what
 * it currently holds, so a closed section is still readable, and problems the policy has on its
 * own are listed first.
 */
export function PolicyEditor({ service, state, policy, onPolicy }: { service: ServiceRef; state: PreviewState; policy: PreviewPolicy; onPolicy: PolicyUpdater }) {
    const problems = policyProblems(policy, service, state)
    const baseline = state.environments.find((env) => env.id === policy.defaultBaselineId)?.name
    return (
        <div className="space-y-3">
            {problems.length > 0 ? (
                <InlineAlert tone="warn" title={problems.length === 1 ? 'One thing to check' : `${String(problems.length)} things to check`}>
                    <ul className="list-disc pl-4">
                        {problems.map((problem, index) => (
                            <li key={`${String(index)}-${problem}`}>{problem}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}
            {!policy.enabled ? <InlineAlert title="Preview mode is off">You can prepare the policy now. Nothing uses it until you turn preview mode on.</InlineAlert> : null}

            <Disclosure title="When a preview starts" meta={`${String(policy.triggers.length)} ${policy.triggers.length === 1 ? 'trigger' : 'triggers'}${policy.approval.required ? ', needs approval' : ''}`} defaultOpen>
                <TriggerEditor policy={policy} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="How it runs" meta={policy.instance.mode === 'slot' ? `${String(policy.instance.slots.length)} slots` : policy.instance.skipWhenUnchanged ? 'own deployment, skipped when unchanged' : 'own deployment'}>
                <InstanceEditor policy={policy} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="What it is cut from" meta={baseline ? `${baseline}${policy.baseline.length > 0 ? ` and ${String(policy.baseline.length)} exceptions` : ''}` : 'not chosen'}>
                <BaselineEditor policy={policy} environments={state.environments} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="What it uses" meta={`${String(service.dependsOn.length)} ${service.dependsOn.length === 1 ? 'dependency' : 'dependencies'}`} defaultOpen>
                <DependenciesEditor service={service} state={state} policy={policy} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="Address and access" meta={policy.traffic.urlPattern}>
                <TrafficEditor policy={policy} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="Lifetime and limits">
                <LifecycleEditor policy={policy} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="Grouping">
                <GroupingEditor policy={policy} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="Background work and secrets">
                <SafetyEditor policy={policy} onPolicy={onPolicy} />
            </Disclosure>
            <Disclosure title="Notifications">
                <NotifyEditor policy={policy} onPolicy={onPolicy} />
            </Disclosure>
        </div>
    )
}
