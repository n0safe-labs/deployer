'use client'

import { Eraser } from 'lucide-react'
import { useState } from 'react'

import type {
    CdnConfiguration,
    CdnPurgeKind,
} from '@deployer/bff-contracts/modules/cdn'
import {
    Button,
    Dialog,
    DialogContent,
    Field,
    InlineAlert,
    Select,
    Textarea,
} from '@deployer/ui/dashboard'

import { usePurgeCdn } from '@/domains/cdn/hooks'
import {
    parsePurgeTargets,
    purgeBodyFromDraft,
    purgeDraftIssue,
    purgeOutcomeText,
    purgeOutcomeTone,
    purgeTargetsLabel,
} from '@/domains/cdn/model'

const KINDS: readonly { value: CdnPurgeKind; label: string; hint: string }[] = [
    {
        value: 'all',
        label: 'Everything',
        hint: 'Purge every cached object for the host.',
    },
    {
        value: 'path',
        label: 'Paths',
        hint: 'One path per line; each must start with /.',
    },
    {
        value: 'tag',
        label: 'Tags',
        hint: 'One cache tag per line.',
    },
]

/**
 * Purge one configuration.
 *
 * The dialog does not close on a refusal: the person must read "not sent".
 * Only a provider-accepted purge renders the live tone.
 */
export function PurgeDialog({
    config,
    providerConfigured,
    onClose,
}: {
    config: CdnConfiguration
    providerConfigured: boolean
    onClose: () => void
}) {
    const [kind, setKind] = useState<CdnPurgeKind>('all')
    const [targetsText, setTargetsText] = useState('')
    const purge = usePurgeCdn()
    const issue = purgeDraftIssue(kind, targetsText)
    const declarative = config.provider === 'none' || !providerConfigured

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent
                title={`Purge ${config.host}`}
                description="A purge is an irreversible side effect at the CDN provider. The ledger records exactly what was sent."
                footer={
                    <>
                        <Button variant="secondary" onClick={onClose}>
                            Close
                        </Button>
                        <Button
                            variant="primary"
                            loading={purge.pending}
                            disabled={purge.pending || issue !== null}
                            onClick={() => {
                                purge.mutate({
                                    id: config.id,
                                    body: purgeBodyFromDraft(kind, targetsText),
                                })
                            }}
                        >
                            <Eraser aria-hidden />
                            Purge
                        </Button>
                    </>
                }
            >
                <div className="flex flex-col gap-4">
                    {declarative ? (
                        <InlineAlert tone="warn" title="Nothing will be sent">
                            {config.provider === 'none'
                                ? 'This configuration has no purge provider. The attempt is recorded as a refusal; the cache is unchanged.'
                                : 'The HTTP provider has no credentials on this deployment. The attempt is recorded as a refusal; the cache is unchanged.'}
                        </InlineAlert>
                    ) : null}

                    <Field label="What to purge">
                        <Select
                            value={kind}
                            onValueChange={(value) => {
                                setKind(value as CdnPurgeKind)
                                purge.reset()
                            }}
                            options={KINDS.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                                description: entry.hint,
                            }))}
                        />
                    </Field>

                    {kind === 'all' ? (
                        <p className="text-muted-foreground text-sm">
                            {purgeTargetsLabel(kind, [])}
                        </p>
                    ) : (
                        <Field
                            label="Targets"
                            hint="One per line, or comma separated. The provider receives this exact list."
                            error={issue ?? undefined}
                        >
                            <Textarea
                                value={targetsText}
                                mono
                                rows={4}
                                placeholder={
                                    kind === 'path'
                                        ? '/assets/*\n/index.html'
                                        : 'release-42'
                                }
                                onChange={(event) => {
                                    setTargetsText(event.target.value)
                                    purge.reset()
                                }}
                            />
                        </Field>
                    )}

                    {kind === 'all' || targetsText.trim() === '' ? null : (
                        <p className="text-muted-foreground text-sm">
                            Parsed targets:{' '}
                            <span className="font-mono">
                                {parsePurgeTargets(targetsText).join(', ') ||
                                    '—'}
                            </span>
                        </p>
                    )}

                    {purge.data === undefined ? null : (
                        <InlineAlert
                            tone={
                                purgeOutcomeTone(purge.data) === 'live'
                                    ? 'info'
                                    : purgeOutcomeTone(purge.data) === 'fault'
                                      ? 'danger'
                                      : 'warn'
                            }
                            title={
                                purge.data.outcome === 'purged'
                                    ? 'Purged'
                                    : purge.data.outcome === 'refused'
                                      ? 'Not sent'
                                      : 'Failed'
                            }
                        >
                            {purgeOutcomeText(purge.data)}
                        </InlineAlert>
                    )}
                    {purge.error === null ? null : (
                        <InlineAlert tone="danger" title="Purge failed">
                            The request did not reach the runtime. Nothing is
                            claimed purged.
                        </InlineAlert>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
