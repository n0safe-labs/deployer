'use client'

import { useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    TextInput,
    errorMessage,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import {
    useScaleApplyRelease,
    useScalePreviewRelease,
} from '@/domains/releases/hooks'
import {
    canApplyScalePreview,
    formatByteCount,
    parseReplicaTarget,
    scaleCapacityWord,
} from '@/domains/releases/models'

/**
 * D01 Feature 2 (dashboard half) — scale this service's swarm replicas.
 *
 * The operator types a target, asks for a preview, reads the runtime's own
 * guardrail answer (environment bounds, autoscaling ceiling, project quota,
 * measured capacity, scale-to-zero declaration) and only then applies. The
 * preview is explicit — no polling, no interval: it judges the count in the
 * box at the moment it is asked. Editing the count afterwards invalidates
 * the preview for Apply, so a verdict about one target can never be applied
 * to another. Refusals render verbatim, from the preview or from the apply
 * the runtime judges again.
 */
export function ScaleControl({
    serviceId,
    serviceName,
}: {
    serviceId: string
    serviceName: string | null
}) {
    const [targetText, setTargetText] = useState('')
    const [appliedTarget, setAppliedTarget] = useState<number | null>(null)
    const entered = parseReplicaTarget(targetText)

    const previewMutation = useScalePreviewRelease()
    const preview = previewMutation.data ?? null
    const apply = useScaleApplyRelease({
        onDone: () => {
            setAppliedTarget(entered)
        },
    })

    const canApply =
        canApplyScalePreview(preview, entered) &&
        appliedTarget !== entered &&
        !apply.pending
    const previewStale = preview !== null && entered !== preview.targetReplicas

    const rows: KeyValueItem[] =
        preview === null
            ? []
            : [
                  {
                      label: 'Current replicas',
                      value:
                          preview.currentReplicas === null
                              ? 'Not reported'
                              : String(preview.currentReplicas),
                  },
                  ...(preview.currentReplicasReason === null
                      ? []
                      : [
                            {
                                label: 'Current count',
                                value: preview.currentReplicasReason,
                            },
                        ]),
                  { label: 'Target', value: String(preview.targetReplicas) },
                  {
                      label: 'Environment',
                      value: preview.environment ?? 'Not resolved',
                  },
                  ...(preview.environmentBoundsReason === null
                      ? []
                      : [
                            {
                                label: 'Environment bounds',
                                value: preview.environmentBoundsReason,
                            },
                        ]),
                  {
                      label: 'Environment minimum',
                      value:
                          preview.environmentMinReplicas === null
                              ? 'Not resolved'
                              : String(preview.environmentMinReplicas),
                  },
                  {
                      label: 'Environment maximum',
                      value:
                          preview.environmentMaxReplicas === null
                              ? 'Not resolved'
                              : String(preview.environmentMaxReplicas),
                  },
                  {
                      label: 'Autoscaling ceiling',
                      value:
                          preview.autoscalingCeiling === null
                              ? 'None declared'
                              : String(preview.autoscalingCeiling),
                  },
                  {
                      label: 'Autoscaling minimum',
                      value:
                          preview.autoscalingMinReplicas === null
                              ? 'None declared'
                              : String(preview.autoscalingMinReplicas),
                  },
                  ...(preview.autoscalingReason === null
                      ? []
                      : [
                            {
                                label: 'Autoscaling',
                                value: preview.autoscalingReason,
                            },
                        ]),
                  {
                      label: 'Project quota',
                      value:
                          preview.quotaLimitReplicas === null
                              ? 'No quota configured'
                              : `${String(preview.quotaLimitReplicas)} replica(s) · ${preview.quotaAllowed ? 'within quota' : 'over quota'}`,
                  },
                  ...(preview.quotaReason === null
                      ? []
                      : [{ label: 'Quota', value: preview.quotaReason }]),
                  {
                      label: 'Node capacity',
                      value: scaleCapacityWord(preview.capacity),
                  },
                  { label: 'Capacity', value: preview.capacity.reason },
                  {
                      label: 'Eligible nodes',
                      value:
                          preview.capacity.eligibleNodeCount === null
                              ? 'Not reported'
                              : String(preview.capacity.eligibleNodeCount),
                  },
                  {
                      label: 'CPU capacity',
                      value: `${cpuCount(preview.capacity.totalCpuNanoCpus)} total · ${cpuCount(preview.capacity.projectedCpuNanoCpus)} projected`,
                  },
                  {
                      label: 'Memory capacity',
                      value: `${formatByteCount(preview.capacity.totalMemoryBytes) ?? 'Not reported'} total · ${formatByteCount(preview.capacity.projectedMemoryBytes) ?? 'Not reported'} projected`,
                  },
                  {
                      label: 'Scale to zero',
                      value: `${preview.scaleToZeroAllowed ? 'Allowed' : 'Not allowed'} (${preview.scaleToZeroSource})`,
                  },
                  {
                      label: 'Scale-to-zero basis',
                      value: preview.scaleToZeroReason,
                  },
              ]

    return (
        <Panel
            title="Scale replicas"
            description={`Replica count of ${serviceName ?? 'this service'}’s live swarm service. Preview judges the count with the runtime’s guardrails — environment bounds, autoscaling ceiling, project quota and measured node capacity — and nothing changes until you apply.`}
            padded
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                    <Field
                        label="Target replicas"
                        hint="0 to 100. Preview first — Apply stays disabled until the preview allows this exact count."
                    >
                        <TextInput
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={100}
                            step={1}
                            aria-label="Target replicas"
                            placeholder="e.g. 3"
                            value={targetText}
                            onChange={(event) => {
                                setTargetText(event.target.value)
                            }}
                        />
                    </Field>
                    <Button
                        variant="secondary"
                        loading={previewMutation.isPending}
                        disabled={entered === null}
                        onClick={() => {
                            if (entered === null) return
                            setAppliedTarget(null)
                            previewMutation.mutate({
                                params: { serviceId },
                                body: { replicas: entered },
                            })
                        }}
                    >
                        Preview
                    </Button>
                    <Button
                        variant="primary"
                        loading={apply.pending}
                        disabled={!canApply}
                        onClick={() => {
                            if (entered === null) return
                            apply.mutate({ serviceId, replicas: entered })
                        }}
                    >
                        Apply scale
                    </Button>
                </div>

                {previewStale ? (
                    <p className="text-muted-foreground text-sm">
                        The count changed since the preview. Preview again
                        before applying.
                    </p>
                ) : null}

                {previewMutation.error !== null ? (
                    <InlineAlert tone="danger" title="Scale preview failed">
                        {errorMessage(previewMutation.error)}
                    </InlineAlert>
                ) : null}

                {preview !== null ? (
                    <div className="space-y-4">
                        <KeyValueList items={rows} />
                        {preview.allowed ? (
                            <InlineAlert tone="info" title="Scale allowed">
                                The runtime would accept{' '}
                                {String(preview.targetReplicas)} replica(s)
                                today. Applying re-judges the same guardrails.
                            </InlineAlert>
                        ) : (
                            <InlineAlert
                                tone="danger"
                                title="The runtime would refuse this scale"
                            >
                                {preview.refusalReason ??
                                    'The runtime returned no reason.'}
                            </InlineAlert>
                        )}
                    </div>
                ) : null}

                {apply.error !== null ? (
                    <InlineAlert tone="danger" title="Scale failed">
                        {errorMessage(apply.error)}
                    </InlineAlert>
                ) : null}

                {apply.data !== undefined &&
                appliedTarget !== null &&
                appliedTarget === entered ? (
                    <InlineAlert tone="info" title={apply.data.message}>
                        {apply.data.auditRecorded === true
                            ? 'The scale was recorded on the deployment.'
                            : apply.data.auditRecorded === false
                              ? 'The engine scaled, but the scale was not recorded on the deployment row.'
                              : 'The runtime did not report whether the scale was recorded on the deployment row.'}
                    </InlineAlert>
                ) : null}
            </div>
        </Panel>
    )
}

function cpuCount(nanoCpus: number | null): string {
    return nanoCpus === null
        ? 'Not reported'
        : `${(nanoCpus / 1_000_000_000).toFixed(2)} CPU`
}
