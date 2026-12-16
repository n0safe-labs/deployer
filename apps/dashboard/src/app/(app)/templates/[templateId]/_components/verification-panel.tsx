'use client'

import type { TemplateVerificationSummary } from '@deployer/bff-contracts'
import {
    Button,
    InlineAlert,
    KeyValueList,
    Panel,
    Stack,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useRunTemplateVerification } from '@/domains/templates/hooks'
import {
    verifiedBadgeView,
    verificationModeView,
} from '@/domains/templates/model'

interface EvidenceAssertion {
    label: string
    tone: 'live' | 'fault' | 'idle'
    word: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function assertionOf(value: unknown): EvidenceAssertion | null {
    if (!isRecord(value)) return null
    const label =
        typeof value.label === 'string'
            ? value.label
            : typeof value.name === 'string'
              ? value.name
              : null
    if (label === null || label.trim() === '') return null
    if (typeof value.passed === 'boolean') {
        return value.passed
            ? { label, tone: 'live', word: 'Passed' }
            : { label, tone: 'fault', word: 'Failed' }
    }
    const status =
        typeof value.status === 'string'
            ? value.status
            : typeof value.result === 'string'
              ? value.result
              : null
    if (status === 'pass' || status === 'passed') {
        return { label, tone: 'live', word: 'Passed' }
    }
    if (status === 'fail' || status === 'failed') {
        return { label, tone: 'fault', word: 'Failed' }
    }
    return { label, tone: 'idle', word: 'Not reported' }
}

function assertionsOf(
    summary: TemplateVerificationSummary | undefined
): EvidenceAssertion[] {
    const evidence: unknown = summary?.evidence
    if (!isRecord(evidence) || !Array.isArray(evidence.assertions)) return []
    const assertions: EvidenceAssertion[] = []
    for (const entry of evidence.assertions) {
        const assertion = assertionOf(entry)
        if (assertion !== null) assertions.push(assertion)
    }
    return assertions
}

/**
 * The verification state of the selected exact version. install-shape is a
 * preflight only; deploy-smoke names the real deployment evidence or the typed
 * dependency refusal. The badge is idle unless a real run passed.
 */
export function VerificationPanel({
    verification,
    selectedVersion,
    templateId,
    serviceId,
}: {
    verification: TemplateVerificationSummary | undefined
    selectedVersion: string
    templateId: string
    serviceId?: string | null
}) {
    const runVerification = useRunTemplateVerification()
    const badge = verifiedBadgeView(verification)
    const assertions = assertionsOf(verification)
    const modeView = verificationModeView(verification)
    const coveredVersion = verification?.version ?? null
    const coversOtherVersion =
        coveredVersion !== null && coveredVersion !== selectedVersion
    const errorMessage =
        runVerification.error === null ? null : runVerification.error.message

    return (
        <Panel
            title="Verification"
            description="Install-shape is a preflight check without a deployment; deploy-smoke exercises a real service and records the deployment outcome."
            actions={<StatusMark tone={badge.tone} word={badge.word} />}
            padded
        >
            <Stack gap={3}>
                <KeyValueList
                    items={[
                        {
                            label: 'State',
                            value: (
                                <StatusMark
                                    tone={badge.tone}
                                    word={badge.word}
                                />
                            ),
                        },
                        {
                            label: 'Evidence mode',
                            value: modeView.label,
                        },
                        {
                            label: 'Deployment',
                            value: modeView.deploymentId ?? 'None recorded',
                        },
                        {
                            label: 'Deployment status',
                            value: modeView.deploymentStatus ?? 'Not reported',
                        },
                        {
                            label: 'Missing dependency',
                            value: modeView.dependency ?? 'None',
                        },
                        {
                            label: 'Version verified',
                            value:
                                coveredVersion === null
                                    ? 'Not recorded'
                                    : `v${coveredVersion}`,
                        },
                        {
                            label: 'Checked at',
                            value: (
                                <Time value={verification?.checkedAt ?? null} />
                            ),
                        },
                    ]}
                />
                {modeView.refusal !== null ? (
                    <InlineAlert tone="danger" title="Verification refused">
                        {modeView.refusal}
                    </InlineAlert>
                ) : null}
                {errorMessage !== null ? (
                    <InlineAlert tone="danger" title="Verification run refused">
                        {errorMessage}
                    </InlineAlert>
                ) : null}
                {coversOtherVersion ? (
                    <p className="text-muted-foreground text-sm">
                        Verification covers v{coveredVersion}; v
                        {selectedVersion} is not verified.
                    </p>
                ) : null}
                {assertions.length > 0 ? (
                    <div className="space-y-2">
                        <h3 className="text-sm font-medium">Evidence</h3>
                        <ul className="space-y-1">
                            {assertions.map((assertion) => (
                                <li
                                    key={assertion.label}
                                    className="flex flex-wrap items-center gap-2"
                                >
                                    <StatusMark
                                        tone={assertion.tone}
                                        word={assertion.word}
                                    />
                                    <span className="text-muted-foreground">
                                        {assertion.label}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="secondary"
                        loading={runVerification.pending}
                        disabled={runVerification.pending}
                        onClick={() => {
                            runVerification.mutate({
                                templateId,
                                version: selectedVersion,
                                mode: 'install-shape',
                            })
                        }}
                    >
                        Run install-shape preflight
                    </Button>
                    <Button
                        variant="primary"
                        loading={runVerification.pending}
                        disabled={runVerification.pending}
                        onClick={() => {
                            runVerification.mutate({
                                templateId,
                                version: selectedVersion,
                                mode: 'deploy-smoke',
                                ...(serviceId === undefined ||
                                serviceId === null
                                    ? {}
                                    : { serviceId }),
                            })
                        }}
                    >
                        Run deploy-smoke
                    </Button>
                </div>
                <p className="text-muted-foreground text-sm">
                    Platform operators only — the server refuses for anyone
                    else. Without a linked service or reachable deployment
                    runner the server records a typed refusal naming{' '}
                    deployment-runner instead of a pass.
                </p>
            </Stack>
        </Panel>
    )
}
