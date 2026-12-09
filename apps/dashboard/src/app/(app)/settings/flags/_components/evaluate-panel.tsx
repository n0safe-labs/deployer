'use client'

import { useState } from 'react'

import type {
    FeatureFlag,
    FeatureFlagKind,
} from '@deployer/bff-contracts/modules/flags'
import {
    Button,
    CodeBlock,
    errorMessage,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { useEvaluateFeatureFlag } from '@/domains/flags/hooks'
import {
    defaultEditorText,
    evaluationReasonLabel,
    evaluationTone,
    FEATURE_FLAG_KINDS,
    parseEditorValue,
    type ScopeChoices,
} from '@/domains/flags/model'

const ANY = '__any__'

/**
 * An honest preview: the caller explicitly supplies the fallback, the server
 * evaluates, and the panel shows `source`/`reason` — including the case where
 * nothing matched and the fallback was returned.
 */
export function FlagEvaluatePanel({
    flags,
    choices,
}: {
    flags: readonly FeatureFlag[]
    choices: ScopeChoices
}) {
    const evaluate = useEvaluateFeatureFlag()
    const [key, setKey] = useState(flags[0]?.key ?? '')
    const [projectId, setProjectId] = useState(ANY)
    const [environmentId, setEnvironmentId] = useState(ANY)
    const [serviceId, setServiceId] = useState(ANY)
    const [subjectId, setSubjectId] = useState('')
    const [fallbackKind, setFallbackKind] = useState<FeatureFlagKind>('boolean')
    const [fallbackText, setFallbackText] = useState(
        defaultEditorText('boolean')
    )
    const [inputError, setInputError] = useState<string | undefined>(undefined)
    const [fallbackError, setFallbackError] = useState<string | undefined>(
        undefined
    )

    const result = evaluate.data

    return (
        <Panel
            padded
            title="Evaluate preview"
            description="Runs the same pure evaluator the SDK uses. A refusal returns your fallback; it never invents a value."
        >
            <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Key"
                        hint="Type any key, including one that does not exist."
                        error={inputError}
                        required
                    >
                        <TextInput
                            value={key}
                            onChange={(event) => {
                                setKey(event.target.value)
                                setInputError(undefined)
                            }}
                            mono
                            placeholder="checkout.v2"
                            autoComplete="off"
                        />
                    </Field>
                    <Field
                        label="Subject"
                        hint="Used only for a partial rollout. Leave empty to see a rollout exclusion."
                    >
                        <TextInput
                            value={subjectId}
                            onChange={(event) => {
                                setSubjectId(event.target.value)
                            }}
                            placeholder="user-123"
                            autoComplete="off"
                        />
                    </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Project context">
                        <Select
                            value={projectId}
                            onValueChange={setProjectId}
                            options={[
                                { value: ANY, label: 'No project' },
                                ...choices.projects,
                            ]}
                        />
                    </Field>
                    <Field label="Environment context">
                        <Select
                            value={environmentId}
                            onValueChange={setEnvironmentId}
                            options={[
                                { value: ANY, label: 'No environment' },
                                ...choices.environments,
                            ]}
                        />
                    </Field>
                    <Field label="Service context">
                        <Select
                            value={serviceId}
                            onValueChange={setServiceId}
                            options={[
                                { value: ANY, label: 'No service' },
                                ...choices.services.map((service) => ({
                                    value: service.value,
                                    label: service.label,
                                })),
                            ]}
                        />
                    </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Fallback kind" required>
                        <Select
                            value={fallbackKind}
                            onValueChange={(value) => {
                                const kind = value as FeatureFlagKind
                                setFallbackKind(kind)
                                setFallbackText(defaultEditorText(kind))
                            }}
                            options={FEATURE_FLAG_KINDS.map((kind) => ({
                                value: kind.value,
                                label: kind.label,
                            }))}
                        />
                    </Field>
                    <Field
                        label="Fallback value"
                        hint="Returned untouched whenever the flag cannot serve."
                        error={fallbackError}
                        required
                    >
                        {fallbackKind === 'boolean' ? (
                            <Select
                                value={fallbackText}
                                onValueChange={setFallbackText}
                                options={[
                                    { value: 'true', label: 'true' },
                                    { value: 'false', label: 'false' },
                                ]}
                            />
                        ) : fallbackKind === 'json' ? (
                            <Textarea
                                value={fallbackText}
                                onChange={(event) => {
                                    setFallbackText(event.target.value)
                                }}
                                mono
                                rows={3}
                            />
                        ) : (
                            <TextInput
                                value={fallbackText}
                                onChange={(event) => {
                                    setFallbackText(event.target.value)
                                }}
                                type={
                                    fallbackKind === 'number'
                                        ? 'number'
                                        : 'text'
                                }
                                mono={fallbackKind === 'number'}
                            />
                        )}
                    </Field>
                </div>

                <Button
                    variant="secondary"
                    loading={evaluate.isPending}
                    onClick={() => {
                        const parsed = parseEditorValue(
                            fallbackKind,
                            fallbackText
                        )
                        if (!parsed.ok) {
                            setFallbackError(parsed.error)
                            return
                        }
                        if (key.trim() === '') {
                            setInputError('Enter the key to evaluate.')
                            return
                        }
                        setInputError(undefined)
                        setFallbackError(undefined)
                        evaluate.mutate({
                            key: key.trim(),
                            context: {
                                ...(projectId === ANY ? {} : { projectId }),
                                ...(environmentId === ANY
                                    ? {}
                                    : { environmentId }),
                                ...(serviceId === ANY ? {} : { serviceId }),
                                ...(subjectId.trim() === ''
                                    ? {}
                                    : { subjectId: subjectId.trim() }),
                            },
                            fallback: parsed.value,
                        })
                    }}
                >
                    Evaluate
                </Button>

                {evaluate.error ? (
                    <InlineAlert tone="danger" title="The evaluation failed">
                        {errorMessage(evaluate.error)}
                    </InlineAlert>
                ) : null}

                {result ? (
                    <div className="border-border space-y-3 rounded-lg border p-4">
                        <StatusMark
                            tone={evaluationTone(result.reason)}
                            word={evaluationReasonLabel(result.reason)}
                        />
                        <p className="text-muted-foreground text-sm">
                            {result.source === 'flag'
                                ? 'The stored flag value was returned.'
                                : 'The explicit fallback was returned; no stored value was served.'}
                        </p>
                        <CodeBlock
                            label="Evaluation value"
                            code={JSON.stringify(result.value, null, 2)}
                            maxHeight="12rem"
                        />
                        <p className="text-muted-foreground text-xs">
                            {result.flagId === null
                                ? 'No stored flag matched this key and context.'
                                : `Flag ${result.flagId}${result.scopeKind === null ? '' : ` · ${result.scopeKind} scope`}`}
                        </p>
                    </div>
                ) : null}
            </div>
        </Panel>
    )
}
