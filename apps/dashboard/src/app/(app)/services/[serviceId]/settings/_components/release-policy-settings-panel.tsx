'use client'

import { useEffect, useMemo, useState } from 'react'

import {
    Button,
    Checkbox,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    TextInput,
} from '@deployer/ui/dashboard'

import { ReleasePolicyEditor } from '@/domains/source/components/rules-editor'
import {
    useSaveServiceReleasePolicy,
    useServiceReleasePolicy,
} from '@/domains/source/hooks'
import {
    releasePolicyProblems,
    type ReleasePolicy,
    type ReleaseRollback,
} from '@/domains/source/models/rules'

import {
    isReleasePolicyConflict,
    releasePolicyDraftOf,
    releasePolicySaveBody,
    releasePolicySaveError,
    releasePolicySourceOf,
} from './release-policy-settings-model'

const ROLLBACK_STRATEGIES: readonly {
    readonly value: ReleaseRollback['strategy']
    readonly label: string
}[] = [
    { value: 'previous-release', label: 'Previous successful release' },
    { value: 'previous-image', label: 'Previous image' },
    { value: 'manual', label: 'Manual target' },
]

/**
 * The saved release policy of an existing service, edited from its settings page.
 *
 * It reuses the wizard's policy editor and the version-guarded write hook: the
 * read's `version` travels as `expectedVersion`; a stale save shows the server's
 * conflict refusal and reloads the latest policy instead of overwriting it.
 */
export function ReleasePolicySettingsPanel({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const query = useServiceReleasePolicy(projectId, serviceId)
    const save = useSaveServiceReleasePolicy(projectId, serviceId)
    const [draft, setDraft] = useState<ReleasePolicy | null>(null)
    const [savedJson, setSavedJson] = useState('')
    const [conflict, setConflict] = useState<string | null>(null)
    const [saveError, setSaveError] = useState<string | null>(null)

    const record = query.data
    useEffect(() => {
        if (record === undefined) return
        const next = releasePolicyDraftOf(record)
        setDraft(next)
        setSavedJson(JSON.stringify(next))
        setConflict(null)
        setSaveError(null)
    }, [record])

    const source = useMemo(
        () => (draft === null ? null : releasePolicySourceOf(draft)),
        [draft]
    )
    const problems = useMemo(
        () =>
            draft === null || source === null
                ? []
                : releasePolicyProblems(draft, source),
        [draft, source]
    )
    const dirty = draft !== null && JSON.stringify(draft) !== savedJson

    if (query.isPending) {
        return (
            <Panel title="Release workflow" padded>
                <SkeletonRows rows={4} />
            </Panel>
        )
    }
    if (query.isError && record === undefined) {
        return (
            <Panel title="Release workflow" padded>
                <ReadError
                    what="the release policy"
                    onRetry={() => void query.refetch()}
                />
            </Panel>
        )
    }
    if (record === undefined || draft === null || source === null) return null

    const setPolicy = (next: ReleasePolicy) => {
        setDraft(next)
        setSaveError(null)
    }
    const setRollback = (patch: Partial<ReleaseRollback>) => {
        setPolicy({ ...draft, rollback: { ...draft.rollback, ...patch } })
    }
    const reload = () => {
        setConflict(null)
        setSaveError(null)
        void query.refetch()
    }
    const savePolicy = async () => {
        setSaveError(null)
        setConflict(null)
        try {
            await save.mutateAsync(releasePolicySaveBody(draft, record.version))
            setSavedJson(JSON.stringify(draft))
        } catch (error) {
            if (isReleasePolicyConflict(error)) {
                setConflict(
                    'The release policy changed since you opened it. Reload the latest version before saving again.'
                )
                void query.refetch()
                return
            }
            setSaveError(releasePolicySaveError(error))
        }
    }

    return (
        <Panel
            title="Release workflow"
            description="When this service releases, how concurrent releases are handled and what rollback restores. Saved with version protection."
            padded
        >
            <div className="space-y-5">
                {record.problems.length > 0 ? (
                    <InlineAlert
                        tone="warn"
                        title="The saved release policy needs attention"
                    >
                        <ul className="list-disc space-y-1 pl-5">
                            {record.problems.map((problem) => (
                                <li key={problem}>{problem}</li>
                            ))}
                        </ul>
                    </InlineAlert>
                ) : null}

                <ReleasePolicyEditor
                    source={source}
                    policy={draft}
                    onChange={setPolicy}
                />

                <div className="border-border space-y-4 rounded-lg border p-4">
                    <div>
                        <p className="text-sm font-medium">Rollback</p>
                        <p className="text-muted-foreground text-xs">
                            What a requested or automatic rollback restores.
                        </p>
                    </div>
                    <Checkbox
                        checked={draft.rollback.enabled}
                        onCheckedChange={(enabled) => {
                            setRollback({ enabled })
                        }}
                        label="Allow rollback"
                        description="A release can return to a previous version."
                    />
                    <Field label="Rollback target">
                        <Select
                            value={draft.rollback.strategy}
                            onValueChange={(value) => {
                                setRollback({
                                    strategy:
                                        value as ReleaseRollback['strategy'],
                                })
                            }}
                            options={ROLLBACK_STRATEGIES.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                        />
                    </Field>
                    <Checkbox
                        checked={draft.rollback.automatic}
                        onCheckedChange={(automatic) => {
                            setRollback({ automatic })
                        }}
                        label="Roll back automatically after a failed health gate"
                        description="The previous version is restored without waiting for a person."
                    />
                    <Field
                        label="Rollback attempts"
                        hint="A whole number from 1 to 5."
                    >
                        <TextInput
                            value={String(draft.rollback.maxAttempts)}
                            inputMode="numeric"
                            mono
                            onChange={(event) => {
                                const next = Number(event.target.value.trim())
                                setRollback({
                                    maxAttempts: Number.isInteger(next)
                                        ? next
                                        : 1,
                                })
                            }}
                        />
                    </Field>
                </div>

                {problems.length > 0 ? (
                    <InlineAlert tone="warn" title="Fix these before saving">
                        <ul className="list-disc space-y-1 pl-5">
                            {problems.map((problem) => (
                                <li key={problem}>{problem}</li>
                            ))}
                        </ul>
                    </InlineAlert>
                ) : null}

                {conflict === null ? null : (
                    <InlineAlert tone="warn" title="The policy changed">
                        {conflict}
                        <div className="mt-2">
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={reload}
                            >
                                Reload latest
                            </Button>
                        </div>
                    </InlineAlert>
                )}
                {saveError === null ? null : (
                    <InlineAlert
                        tone="danger"
                        title="The release policy was not saved"
                    >
                        {saveError}
                    </InlineAlert>
                )}

                <div className="flex justify-end gap-2">
                    <Button
                        variant="secondary"
                        disabled={!dirty || save.pending}
                        onClick={reload}
                    >
                        Discard changes
                    </Button>
                    <Button
                        variant="primary"
                        loading={save.pending}
                        disabled={!dirty || problems.length > 0}
                        onClick={() => {
                            void savePolicy()
                        }}
                    >
                        Save release policy
                    </Button>
                </div>
            </div>
        </Panel>
    )
}
