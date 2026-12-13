'use client'

import { InlineAlert } from '@deployer/ui/dashboard'

import { primitiveInfo } from '../../../core/types'

import type {
    ComposeInterpolationIssue,
    PlannedService,
    SplitPlan,
} from '../../../compose/compose'

/**
 * The last look before the import writes anything: every service the file becomes, the port it
 * opens, the volumes and health check it keeps, and the wires between them. The launch step has
 * already shown the same plan; this is the confirmation, not another editor.
 */
export function ComposeSplitStep({
    plan,
    path,
    names,
    problems,
    unresolved,
}: {
    plan: SplitPlan
    path: string
    /** The platform name each planned service will get. */
    names: ReadonlyMap<string, string>
    /** Name collisions in the chosen group, or anything else that blocks the import. */
    problems: readonly string[]
    unresolved: readonly ComposeInterpolationIssue[]
}) {
    const describe = (service: PlannedService) => {
        const component = service.components[0]
        if (component === undefined) return ''
        const parts: string[] = [
            component.image ?? component.build ?? 'build from the repository',
        ]
        if (component.ports.length > 0)
            parts.push(
                component.ports
                    .map(
                        (port) =>
                            `${port.name} ${String(port.number)} (${port.exposure})`
                    )
                    .join(', ')
            )
        if (component.volumes.length > 0)
            parts.push(
                `${String(component.volumes.length)} volume${component.volumes.length === 1 ? '' : 's'}`
            )
        if (component.healthcheck !== null) parts.push('health check')
        if (Object.keys(component.environment).length > 0)
            parts.push(
                `${String(Object.keys(component.environment).length)} variable${Object.keys(component.environment).length === 1 ? '' : 's'}`
            )
        return parts.join(' · ')
    }

    return (
        <div className="space-y-4">
            <p className="text-sm">
                {String(plan.services.length)} compose{' '}
                {plan.services.length === 1 ? 'service' : 'services'} from{' '}
                <span className="font-mono">{path}</span> become{' '}
                {plan.services.length === 1 ? 'a service' : 'services'} in this
                group.
            </p>
            <ul className="divide-border divide-y rounded-lg border">
                {plan.services.map((service) => {
                    const component = service.components[0]
                    return (
                        <li key={service.name} className="space-y-1 px-3 py-2">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                <span>
                                    <span className="font-medium">
                                        {names.get(service.name) ??
                                            service.name}
                                    </span>
                                    <span className="text-muted-foreground">
                                        {' '}
                                        (
                                        {component === undefined
                                            ? 'service'
                                            : primitiveInfo(
                                                  component.primitive
                                              ).label.toLowerCase()}
                                        )
                                    </span>
                                </span>
                                <span className="text-muted-foreground font-mono text-xs">
                                    {describe(service)}
                                </span>
                            </div>
                        </li>
                    )
                })}
            </ul>
            {plan.bindings.length === 0 ? null : (
                <p className="text-muted-foreground text-xs">
                    Wires:{' '}
                    {plan.bindings
                        .map(
                            (binding) =>
                                `${binding.consumer} → ${binding.provider}${binding.envVar === null ? '' : ` (${binding.envVar})`}`
                        )
                        .join(', ')}
                    .
                </p>
            )}
            {plan.warnings.map((warning) => (
                <InlineAlert key={warning} tone="warn">
                    {warning}
                </InlineAlert>
            ))}
            {unresolved.length === 0 ? null : (
                <InlineAlert
                    tone="warn"
                    title={`${String(unresolved.length)} variable${unresolved.length === 1 ? '' : 's'} need a value`}
                >
                    <ul className="list-disc space-y-1 pl-4">
                        {unresolved.map((issue) => (
                            <li key={`${issue.path}:${issue.expression}`}>
                                <span className="font-mono">{issue.path}</span>{' '}
                                uses {issue.expression}. It is not written to
                                the service; set it on the service&rsquo;s
                                variables after import.
                            </li>
                        ))}
                    </ul>
                </InlineAlert>
            )}
            {problems.map((problem) => (
                <InlineAlert key={problem} tone="warn">
                    {problem}
                </InlineAlert>
            ))}
        </div>
    )
}
