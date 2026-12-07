'use client'

import { CircleAlert } from 'lucide-react'
import { useId } from 'react'

import type { DockerCleanupPolicy } from '@deployer/bff-contracts'
import {
    Button,
    Bytes,
    Checkbox,
    Duration,
    errorMessage,
    Field,
    Form,
    FormActions,
    InlineAlert,
    Switch,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    CLEANUP_SCOPES,
    cleanupDraft,
    cleanupDraftErrors,
    cleanupPolicyFromDraft,
    type CleanupDraft,
} from '@/domains/docker-cleanup/model'

/**
 * The whole policy, as the runtime stores it. Saving is a replace, so the form always sends every
 * field; an empty trigger field becomes `null` and an empty exclusion list becomes `[]`.
 */
export function CleanupPolicyForm({
    policy,
    saving,
    error,
    onSave,
}: {
    policy: DockerCleanupPolicy
    saving: boolean
    error: Error | null
    onSave: (policy: DockerCleanupPolicy) => void
}) {
    const form = useFormState<CleanupDraft>({
        initial: cleanupDraft(policy),
        validate: cleanupDraftErrors,
    })
    const scopeHintId = useId()
    const scopeErrorId = useId()
    const scopeError = form.error('scopes')

    const freeBytes = form.values.minFreeBytes.trim()
    const freeValue =
        /^\d+$/.test(freeBytes) && Number(freeBytes) <= Number.MAX_SAFE_INTEGER
            ? Number(freeBytes)
            : null
    const interval = Number(form.values.intervalSeconds)
    const intervalValid =
        /^\d+$/.test(form.values.intervalSeconds.trim()) &&
        interval >= 60 &&
        interval <= 7 * 24 * 60 * 60

    return (
        <Form
            onSubmit={form.submit((values) => {
                const next = cleanupPolicyFromDraft(values)
                if (next === null) {
                    form.setServerErrors(cleanupDraftErrors(values))
                    return
                }
                onSave(next)
            })}
        >
            <Field
                label="Scheduled cleanup"
                hint="When on, the scheduler evaluates the disk trigger at every check interval."
            >
                <Switch
                    checked={form.values.enabled}
                    onCheckedChange={(enabled) => {
                        form.set('enabled', enabled)
                    }}
                    aria-label="Scheduled cleanup"
                />
            </Field>

            <Field
                label="Dry run"
                hint="Plan and record every run, but remove nothing. This is a safety lock: a manual run cannot turn it off."
            >
                <Switch
                    checked={form.values.dryRun}
                    onCheckedChange={(dryRun) => {
                        form.set('dryRun', dryRun)
                    }}
                    aria-label="Dry run"
                />
            </Field>

            <div className="grid gap-5 sm:grid-cols-2">
                <Field
                    label="Disk threshold (%)"
                    hint="Run when the root filesystem is at least this full."
                    error={form.error('diskThresholdPercent')}
                >
                    <TextInput
                        value={form.values.diskThresholdPercent}
                        onChange={(event) => {
                            form.set('diskThresholdPercent', event.target.value)
                        }}
                        inputMode="numeric"
                        placeholder="80"
                        autoComplete="off"
                    />
                </Field>

                <Field
                    label="Minimum free space (bytes)"
                    hint={
                        freeValue === null ? (
                            'Empty means this trigger is off. Example: 5368709120 is 5 GiB.'
                        ) : (
                            <>
                                Equals <Bytes value={freeValue} /> free.
                            </>
                        )
                    }
                    error={form.error('minFreeBytes')}
                >
                    <TextInput
                        value={form.values.minFreeBytes}
                        onChange={(event) => {
                            form.set('minFreeBytes', event.target.value)
                        }}
                        inputMode="numeric"
                        placeholder="5368709120"
                        autoComplete="off"
                    />
                </Field>

                <Field
                    label="Check interval (seconds)"
                    hint={
                        intervalValid ? (
                            <>
                                Every <Duration ms={interval * 1000} />.
                            </>
                        ) : (
                            '60 seconds to 7 days (604800 seconds).'
                        )
                    }
                    error={form.error('intervalSeconds')}
                    required
                >
                    <TextInput
                        value={form.values.intervalSeconds}
                        onChange={(event) => {
                            form.set('intervalSeconds', event.target.value)
                        }}
                        inputMode="numeric"
                        placeholder="21600"
                        autoComplete="off"
                    />
                </Field>

                <Field
                    label="Minimum age (hours)"
                    hint="Containers, images, volumes and networks younger than this are kept."
                    error={form.error('minAgeHours')}
                    required
                >
                    <TextInput
                        value={form.values.minAgeHours}
                        onChange={(event) => {
                            form.set('minAgeHours', event.target.value)
                        }}
                        inputMode="numeric"
                        placeholder="24"
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Field
                label="Untagged images only"
                hint="When on, images with a tag are kept even when no container uses them."
            >
                <Switch
                    checked={form.values.danglingImagesOnly}
                    onCheckedChange={(danglingImagesOnly) => {
                        form.set('danglingImagesOnly', danglingImagesOnly)
                    }}
                    aria-label="Untagged images only"
                />
            </Field>

            <fieldset
                className="space-y-1.5"
                aria-describedby={
                    scopeError === undefined
                        ? scopeHintId
                        : `${scopeHintId} ${scopeErrorId}`
                }
                aria-invalid={scopeError === undefined ? undefined : true}
            >
                <legend className="text-sm font-medium">
                    What cleanup may remove
                </legend>
                <p id={scopeHintId} className="text-muted-foreground text-sm">
                    At least one scope is required while the policy is enabled.
                </p>
                {scopeError === undefined ? null : (
                    <p
                        id={scopeErrorId}
                        aria-live="polite"
                        className="text-fault flex items-start gap-1.5 text-sm"
                    >
                        <CircleAlert
                            aria-hidden
                            className="mt-0.5 size-4 shrink-0"
                        />
                        <span>{scopeError}</span>
                    </p>
                )}
                <div className="space-y-3">
                    {CLEANUP_SCOPES.map((scope) => (
                        <Checkbox
                            key={scope.key}
                            checked={form.values.scopes[scope.key]}
                            onCheckedChange={(checked) => {
                                form.set('scopes', {
                                    ...form.values.scopes,
                                    [scope.key]: checked,
                                })
                            }}
                            label={scope.label}
                            description={scope.description}
                        />
                    ))}
                </div>
            </fieldset>

            <Field
                label="Never remove"
                hint="One prefix per line. A prefix protects images, containers, volumes and networks whose name starts with it."
                error={form.error('exclusions')}
            >
                <Textarea
                    rows={4}
                    mono
                    value={form.values.exclusions}
                    onChange={(event) => {
                        form.set('exclusions', event.target.value)
                    }}
                    placeholder={'deployer/app\npostgres-data'}
                />
            </Field>

            {error === null ? null : (
                <InlineAlert tone="danger" title="The policy was not saved">
                    {errorMessage(error)}
                </InlineAlert>
            )}

            <FormActions>
                <Button
                    type="button"
                    variant="secondary"
                    disabled={saving}
                    onClick={() => {
                        form.reset()
                    }}
                >
                    Reset changes
                </Button>
                <Button type="submit" variant="primary" loading={saving}>
                    Save policy
                </Button>
            </FormActions>
        </Form>
    )
}
