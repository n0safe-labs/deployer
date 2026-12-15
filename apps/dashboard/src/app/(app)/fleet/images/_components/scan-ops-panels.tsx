'use client'

import { useEffect, useState } from 'react'

import {
    Button,
    errorMessage,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Skeleton,
    Switch,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useFleetImageScanPolicy,
    useFleetImageScanRollup,
    useUpdateFleetImageScanPolicy,
} from '@/domains/fleet/hooks/ops-hooks'
import {
    imageScanUnavailableInfo,
    scanPolicyDraftEqualsPolicy,
    scanPolicyDraftErrors,
    scanPolicyDraftFromPolicy,
    scanPolicyFromDraft,
    scanRollupHasCleanCaveat,
    type ScanPolicyDraft,
} from '@/domains/fleet/models/image-scan-ops-model'

function UnavailableAlert({
    error,
    onRetry,
}: {
    error: unknown
    onRetry: () => void
}) {
    const unavailable = imageScanUnavailableInfo(error)
    if (unavailable === null) {
        return <ReadError what="the fleet scan data" onRetry={onRetry} />
    }
    return (
        <InlineAlert
            tone="danger"
            title="Scan data unavailable"
            action={
                <Button size="sm" onClick={onRetry}>
                    Try again
                </Button>
            }
        >
            <p>
                Dependency:{' '}
                <span className="font-mono text-xs">
                    {unavailable.dependency}
                </span>
                . {unavailable.reason}
            </p>
            <p>
                No scan totals are shown because the persisted store could not
                be read. This is not a clean result.
            </p>
        </InlineAlert>
    )
}

/** Fleet-wide rollup of persisted image scan lifecycle rows and current scans. */
export function FleetScanRollupPanel() {
    const query = useFleetImageScanRollup()
    const data = query.data
    const retry = () => void query.refetch()

    return (
        <Panel
            title="Fleet scan posture"
            description="Persisted scan results for alive fleet images. Unscanned and unavailable images are not clean results."
            meta={
                data === undefined ? undefined : (
                    <span>
                        Generated <Time value={data.generatedAt} />
                    </span>
                )
            }
        >
            {query.isError ? (
                <div className="p-4">
                    <UnavailableAlert error={query.error} onRetry={retry} />
                </div>
            ) : query.isPending && data === undefined ? (
                <div className="p-4" aria-busy="true">
                    <Skeleton className="h-28 w-full" />
                </div>
            ) : data === undefined ? null : (
                <div className="space-y-5 p-4">
                    {scanRollupHasCleanCaveat(data) ? (
                        <InlineAlert
                            tone="warn"
                            title="Not every image has a completed vulnerability scan"
                        >
                            <p>
                                {data.totals.unscanned} unscanned and{' '}
                                {data.totals.unavailable} unavailable image(s)
                                have no completed vulnerability scanner result.
                                They are not clean.
                            </p>
                        </InlineAlert>
                    ) : null}
                    <dl
                        className="grid gap-4 sm:grid-cols-5"
                        aria-label="Tracked image scan states"
                    >
                        {[
                            ['Tracked images', data.totals.images],
                            ['Scanned', data.totals.scanned],
                            ['Stale', data.totals.stale],
                            ['Unscanned', data.totals.unscanned],
                            ['Unavailable', data.totals.unavailable],
                        ].map(([label, value]) => (
                            <div key={String(label)}>
                                <dt className="text-muted-foreground text-sm">
                                    {label}
                                </dt>
                                <dd className="text-lg font-medium tabular-nums">
                                    {value}
                                </dd>
                            </div>
                        ))}
                    </dl>
                    <div className="grid gap-6 sm:grid-cols-2">
                        <div>
                            <h3 className="mb-2 text-sm font-medium">
                                Findings by severity
                            </h3>
                            <dl className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-6">
                                {[
                                    ['Critical', data.findings.critical],
                                    ['High', data.findings.high],
                                    ['Medium', data.findings.medium],
                                    ['Low', data.findings.low],
                                    ['Unknown', data.findings.unknown],
                                    ['Total', data.findings.total],
                                ].map(([label, value]) => (
                                    <div key={String(label)}>
                                        <dt className="text-muted-foreground">
                                            {label}
                                        </dt>
                                        <dd className="font-medium tabular-nums">
                                            {value}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                        <div>
                            <h3 className="mb-2 text-sm font-medium">
                                Affected images
                            </h3>
                            <dl className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-5">
                                {[
                                    ['Critical', data.affectedImages.critical],
                                    ['High', data.affectedImages.high],
                                    ['Medium', data.affectedImages.medium],
                                    ['Low', data.affectedImages.low],
                                    ['Total', data.affectedImages.total],
                                ].map(([label, value]) => (
                                    <div key={String(label)}>
                                        <dt className="text-muted-foreground">
                                            {label}
                                        </dt>
                                        <dd className="font-medium tabular-nums">
                                            {value}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    </div>
                    <div className="text-muted-foreground flex flex-wrap gap-x-6 gap-y-1 text-sm">
                        <span>
                            Last scan:{' '}
                            {data.lastScanAt === null ? (
                                'none recorded'
                            ) : (
                                <Time value={data.lastScanAt} />
                            )}
                        </span>
                        <span>
                            Rescan freshness window:{' '}
                            {data.policy.rescanMaxAgeHours} hours
                            {data.policy.rescanEnabled
                                ? ''
                                : ' (scheduled rescanning off)'}
                        </span>
                        <span>
                            Findings count only completed scans within the
                            freshness window or marked stale; unavailable scans
                            are excluded.
                        </span>
                    </div>
                </div>
            )}
        </Panel>
    )
}

/** Editable shared fleet image-scan policy (stored row read by the runtime scheduler). */
export function FleetScanPolicyPanel() {
    const query = useFleetImageScanPolicy()
    const update = useUpdateFleetImageScanPolicy()
    const policy = query.data
    const [localDraft, setLocalDraft] = useState<ScanPolicyDraft | null>(null)

    useEffect(() => {
        if (policy !== undefined) {
            setLocalDraft(scanPolicyDraftFromPolicy(policy))
        }
    }, [policy])

    const draft =
        localDraft ??
        (policy === undefined ? null : scanPolicyDraftFromPolicy(policy))
    const setDraft = setLocalDraft
    const retry = () => void query.refetch()
    const errors = draft === null ? {} : scanPolicyDraftErrors(draft)
    const parsed = draft === null ? null : scanPolicyFromDraft(draft)
    const unchanged =
        draft === null ||
        policy === undefined ||
        scanPolicyDraftEqualsPolicy(draft, policy)
    const disabled = parsed === null || unchanged || update.pending

    return (
        <Panel
            title="Image scan policy"
            description="Shared fleet policy for scheduled rescanning and stored scan history; the runtime scheduler reads this row."
            meta={
                policy === undefined ? undefined : (
                    <span>
                        Updated{' '}
                        {policy.updatedAt === null ? (
                            'never (defaults)'
                        ) : (
                            <Time value={policy.updatedAt} />
                        )}
                    </span>
                )
            }
        >
            {query.isError ? (
                <div className="p-4">
                    <UnavailableAlert error={query.error} onRetry={retry} />
                </div>
            ) : query.isPending && policy === undefined ? (
                <div className="p-4" aria-busy="true">
                    <Skeleton className="h-40 w-full" />
                </div>
            ) : policy === undefined || draft === null ? null : (
                <div className="space-y-4 p-4">
                    <p className="text-muted-foreground text-sm">
                        Last updated by {policy.updatedBy ?? 'not recorded'}.
                    </p>
                    <form
                        className="space-y-5"
                        onSubmit={(event) => {
                            event.preventDefault()
                            if (disabled || parsed === null) return
                            update.mutate(parsed)
                        }}
                    >
                        <Field
                            label="Scheduled rescanning"
                            hint="When on, the runtime rescans alive images older than the freshness window."
                        >
                            <Switch
                                checked={draft.rescanEnabled}
                                onCheckedChange={(rescanEnabled) => {
                                    setDraft({ ...draft, rescanEnabled })
                                }}
                                aria-label="Scheduled rescanning"
                            />
                        </Field>
                        <div className="grid gap-5 sm:grid-cols-3">
                            <Field
                                label="Rescan max age (hours)"
                                hint="1 to 8760 hours. Older completed scans count as stale."
                                error={errors.rescanMaxAgeHours}
                            >
                                <TextInput
                                    inputMode="numeric"
                                    value={draft.rescanMaxAgeHours}
                                    onChange={(event) => {
                                        setDraft({
                                            ...draft,
                                            rescanMaxAgeHours:
                                                event.target.value,
                                        })
                                    }}
                                    autoComplete="off"
                                />
                            </Field>
                            <Field
                                label="History retention (days)"
                                hint="1 to 3650 days."
                                error={errors.historyRetentionDays}
                            >
                                <TextInput
                                    inputMode="numeric"
                                    value={draft.historyRetentionDays}
                                    onChange={(event) => {
                                        setDraft({
                                            ...draft,
                                            historyRetentionDays:
                                                event.target.value,
                                        })
                                    }}
                                    autoComplete="off"
                                />
                            </Field>
                            <Field
                                label="Max history entries per image"
                                hint="1 to 1000 entries."
                                error={errors.historyMaxEntriesPerImage}
                            >
                                <TextInput
                                    inputMode="numeric"
                                    value={draft.historyMaxEntriesPerImage}
                                    onChange={(event) => {
                                        setDraft({
                                            ...draft,
                                            historyMaxEntriesPerImage:
                                                event.target.value,
                                        })
                                    }}
                                    autoComplete="off"
                                />
                            </Field>
                        </div>
                        {update.isError ? (
                            <InlineAlert
                                tone="danger"
                                title="Policy was not saved"
                            >
                                <p>{errorMessage(update.error)}</p>
                            </InlineAlert>
                        ) : null}
                        <div className="flex justify-end">
                            <Button
                                type="submit"
                                variant="primary"
                                loading={update.pending}
                                disabled={disabled}
                            >
                                Save scan policy
                            </Button>
                        </div>
                    </form>
                </div>
            )}
        </Panel>
    )
}
