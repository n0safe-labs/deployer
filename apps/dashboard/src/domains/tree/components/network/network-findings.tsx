'use client'

import Link from 'next/link'

import { Button, EmptyState, InlineAlert, Panel } from '@deployer/ui/dashboard'

import { pathOfNode } from '../../path'
import { FINDING_SEVERITIES, networkFindings, setPortExposure, settingsHref, type Finding, type FindingSeverity } from '../../routing'
import { useTree } from '../../store'

const HEADINGS: Record<FindingSeverity, string> = {
    problem: 'Needs fixing',
    warning: 'Worth a look',
}

/** What deserves a look on one service, grouped by how much it matters, each with a plain sentence and a fix. */
export function NetworkFindings({ serviceId }: { serviceId: string }) {
    const { state, apply } = useTree()
    const findings = networkFindings(state, serviceId)
    const path = pathOfNode(state, serviceId)

    function fixOf(finding: Finding) {
        const fix = finding.fix
        if (fix === null) return undefined
        if (fix.kind === 'open') {
            return (
                <Button size="sm" asChild>
                    <Link href={settingsHref(path, fix.page)}>{fix.label}</Link>
                </Button>
            )
        }
        return (
            <Button
                size="sm"
                onClick={() => {
                    apply((current) => setPortExposure(current, fix.portId, fix.exposure), fix.label)
                }}
            >
                {fix.label}
            </Button>
        )
    }

    return (
        <Panel title="Network findings" meta={findings.length === 0 ? undefined : String(findings.length)}>
            {findings.length === 0 ? (
                <EmptyState title="Nothing to look at" hint="Every call can get through, and no public port is missing a domain." />
            ) : (
                <div className="space-y-5 p-4">
                    {FINDING_SEVERITIES.map((severity) => {
                        const group = findings.filter((finding) => finding.severity === severity)
                        if (group.length === 0) return null
                        return (
                            <section key={severity} aria-label={HEADINGS[severity]} className="space-y-2">
                                <h3 className="text-sm font-medium">
                                    {HEADINGS[severity]} <span className="text-muted-foreground font-normal">{group.length}</span>
                                </h3>
                                {group.map((finding) => {
                                    const action = fixOf(finding)
                                    return (
                                        <InlineAlert key={finding.id} tone={severity === 'problem' ? 'danger' : 'warn'} title={finding.title} {...(action === undefined ? {} : { action })}>
                                            {finding.sentence}
                                        </InlineAlert>
                                    )
                                })}
                            </section>
                        )
                    })}
                </div>
            )}
        </Panel>
    )
}
