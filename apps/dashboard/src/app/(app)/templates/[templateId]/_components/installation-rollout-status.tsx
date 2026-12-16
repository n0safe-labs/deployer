'use client'

import { KeyValueList, StatusMark, Time } from '@deployer/ui/dashboard'

import { useTemplateRollouts } from '@/domains/templates/hooks'
import {
    rolloutProvenanceView,
    rolloutStateView,
} from '@/domains/templates/model'

/** The latest persisted rollout for one installation, with safe provenance. */
export function InstallationRolloutStatus({
    installationId,
}: {
    installationId: string
}) {
    const rollouts = useTemplateRollouts({ installationId })
    const latest = rollouts.data?.rollouts[0]
    if (latest === undefined) return null
    const state = rolloutStateView(latest.state)
    const provenance = rolloutProvenanceView(latest)
    return (
        <div className="border-border mt-2 space-y-2 rounded-lg border p-2">
            <div className="flex flex-wrap items-center gap-2">
                <StatusMark tone={state.tone} word={state.word} />
                <span className="text-muted-foreground text-sm">
                    v{provenance.fromVersion} → v{provenance.toVersion} ·{' '}
                    {provenance.mode}
                </span>
                <Time value={latest.appliedAt ?? latest.updatedAt} />
            </div>
            <KeyValueList
                items={[
                    {
                        label: 'Rollout state',
                        value: latest.state,
                    },
                    {
                        label: 'Deployment',
                        value: provenance.deploymentId ?? 'Not triggered',
                    },
                    {
                        label: 'Transforms',
                        value:
                            provenance.transformIds.length === 0
                                ? 'None'
                                : provenance.transformIds.join(', '),
                    },
                    {
                        label: 'Provenance digests',
                        value:
                            provenance.fromConfigSha256 === null &&
                            provenance.toConfigSha256 === null
                                ? 'Not recorded'
                                : `${provenance.fromConfigSha256 ?? '—'} → ${provenance.toConfigSha256 ?? '—'}`,
                    },
                    {
                        label: 'Requested by',
                        value: provenance.actor ?? 'Unknown',
                    },
                ]}
            />
            {provenance.error !== null ? (
                <p className="text-fault text-sm">{provenance.error}</p>
            ) : null}
        </div>
    )
}
