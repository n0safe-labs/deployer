'use client'

import { Download, ShieldCheck } from 'lucide-react'
import { useState } from 'react'

import type { ComplianceEvidenceBundle } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useEvidenceBundles,
    useGenerateEvidence,
    useVerifyEvidence,
} from '@/domains/platform-audit/hooks'

function isoDay(offsetDays: number): string {
    const date = new Date()
    date.setUTCDate(date.getUTCDate() + offsetDays)
    return date.toISOString().slice(0, 10)
}

function downloadBundle(bundle: ComplianceEvidenceBundle): void {
    const envelope = {
        payload: bundle.payload,
        payloadHash: bundle.payloadHash,
        signature: bundle.signature,
        signatureAlgorithm: bundle.signatureAlgorithm,
        signingKeyId: bundle.signingKeyId,
    }
    const blob = new Blob([JSON.stringify(envelope, null, 2)], {
        type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `compliance-evidence-${bundle.id}.json`
    link.click()
    URL.revokeObjectURL(url)
}

/**
 * Generate, list, verify and download self-attestation evidence bundles.
 *
 * The download is the exact stored envelope (payload + hash + signature), not a
 * re-rendered summary: a recipient can run the documented offline verifier over
 * it without this screen.
 */
export function EvidenceSection() {
    const [from, setFrom] = useState(() => isoDay(-30))
    const [to, setTo] = useState(() => isoDay(0))
    const bundles = useEvidenceBundles()
    const generate = useGenerateEvidence()
    const verify = useVerifyEvidence()

    const rows = bundles.data?.pages.flatMap((page) => page.items) ?? []
    const invalidPeriod =
        from === '' ||
        to === '' ||
        new Date(from) >= new Date(`${to}T23:59:59.999Z`)

    return (
        <Panel
            title="Evidence"
            description="self-attestation, not a certification — a bundle says what this platform can evidence for a period, never an audit opinion."
            actions={
                <div className="flex flex-wrap items-end gap-2">
                    <Field label="From">
                        <TextInput
                            type="date"
                            className="w-36"
                            value={from}
                            max={to}
                            onChange={(event) => {
                                setFrom(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="To">
                        <TextInput
                            type="date"
                            className="w-36"
                            value={to}
                            min={from}
                            onChange={(event) => {
                                setTo(event.target.value)
                            }}
                        />
                    </Field>
                    <Button
                        variant="secondary"
                        loading={generate.pending}
                        disabled={invalidPeriod}
                        onClick={() => {
                            generate.mutate({
                                from: new Date(
                                    `${from}T00:00:00.000Z`
                                ).toISOString(),
                                to: new Date(
                                    `${to}T23:59:59.999Z`
                                ).toISOString(),
                            })
                        }}
                    >
                        <ShieldCheck aria-hidden />
                        Generate evidence bundle
                    </Button>
                </div>
            }
        >
            {verify.data ? (
                <div className="p-4">
                    <InlineAlert
                        tone={verify.data.verification.ok ? 'info' : 'danger'}
                        title={
                            verify.data.verification.ok
                                ? 'The offline verifier accepts this bundle'
                                : 'The offline verifier rejects this bundle'
                        }
                    >
                        <p>
                            Re-computed canonical JSON, payload hash and
                            signature offline. No network or database was used.
                        </p>
                        <ul className="mt-2 space-y-1">
                            {verify.data.verification.checks.map((check) => (
                                <li key={check.id}>
                                    <span className="font-mono text-xs">
                                        {check.ok ? 'pass' : 'FAIL'}
                                    </span>{' '}
                                    <span className="font-medium">
                                        {check.id}
                                    </span>
                                    {' — '}
                                    {check.detail}
                                </li>
                            ))}
                        </ul>
                    </InlineAlert>
                </div>
            ) : null}
            {verify.isError ? (
                <div className="p-4">
                    <InlineAlert
                        tone="danger"
                        title="Could not verify the bundle"
                    >
                        {verify.error instanceof Error
                            ? verify.error.message
                            : 'The API did not answer.'}
                    </InlineAlert>
                </div>
            ) : null}
            {generate.isError ? (
                <div className="p-4">
                    <InlineAlert
                        tone="danger"
                        title="Could not generate a bundle"
                    >
                        {generate.error instanceof Error
                            ? generate.error.message
                            : 'The API did not answer.'}
                    </InlineAlert>
                </div>
            ) : null}

            {bundles.isError ? (
                <div className="p-4">
                    <ReadError
                        what="the evidence bundles"
                        onRetry={() => void bundles.refetch()}
                    />
                </div>
            ) : (
                <DataTable
                    caption="Compliance evidence bundles"
                    rows={rows}
                    getRowId={(bundle) => bundle.id}
                    minWidth={900}
                    columns={[
                        {
                            id: 'generated',
                            header: 'Generated',
                            primary: true,
                            cell: (bundle) => (
                                <span className="block">
                                    <Time value={bundle.generatedAt} />
                                    <span className="text-muted-foreground block font-mono text-xs">
                                        {bundle.id.slice(0, 8)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'period',
                            header: 'Period',
                            cell: (bundle) => (
                                <span className="text-sm">
                                    <Time
                                        value={bundle.periodFrom}
                                        mode="absolute"
                                    />{' '}
                                    →{' '}
                                    <Time
                                        value={bundle.periodTo}
                                        mode="absolute"
                                    />
                                </span>
                            ),
                        },
                        {
                            id: 'controls',
                            header: 'Controls',
                            cell: (bundle) => (
                                <span className="text-sm">
                                    {bundle.summary.controlsSatisfied}{' '}
                                    satisfied, {bundle.summary.controlsPartial}{' '}
                                    partial,{' '}
                                    {bundle.summary.controlsNotEvidenced} not
                                    evidenced
                                    {bundle.summary.chainOk ? null : (
                                        <span className="text-fault block">
                                            Chain did not verify
                                        </span>
                                    )}
                                </span>
                            ),
                        },
                        {
                            id: 'signature',
                            header: 'Signature',
                            hideBelow: 'md',
                            cell: (bundle) => (
                                <span className="block text-sm">
                                    <Badge>{bundle.signatureAlgorithm}</Badge>
                                    <span className="text-muted-foreground block font-mono text-xs">
                                        {bundle.signingKeyId ?? 'no key id'}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'actions',
                            header: 'Actions',
                            align: 'end',
                            cell: (bundle) => (
                                <span className="flex justify-end gap-1">
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        loading={
                                            verify.isPending &&
                                            verify.variables === bundle.id
                                        }
                                        onClick={() => {
                                            verify.mutate(bundle.id)
                                        }}
                                    >
                                        Verify
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            downloadBundle(bundle)
                                        }}
                                    >
                                        <Download aria-hidden />
                                        Download
                                    </Button>
                                </span>
                            ),
                        },
                    ]}
                    empty={
                        <EmptyState
                            title="No evidence bundle yet"
                            hint="Pick a period and generate one. The list keeps the signed document, not a rendering of it."
                        />
                    }
                />
            )}
        </Panel>
    )
}
