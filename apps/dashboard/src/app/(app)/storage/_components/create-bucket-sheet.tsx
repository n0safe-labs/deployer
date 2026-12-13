'use client'

import { useState } from 'react'

import type {
    ServicesStorageBucketCreateInput,
    ServicesStorageBucketView,
} from '@deployer/bff-contracts'
import {
    Field,
    FormSheet,
    InlineAlert,
    Select,
    TextInput,
    errorMessage,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useCreateStorageBucket,
    useStorageProjectChoices,
} from '@/domains/storage/hooks'
import { isObjectStorageUnavailable } from '@/domains/storage/model'
import { AppLink } from '@/lib/nav/app-link'
import { Groups } from '@/routes'

const NO_PROJECT = ''

/**
 * Create a managed bucket.
 *
 * The runtime provisions a REAL backend bucket (self-hosted MinIO by default)
 * and mints a bucket-scoped credential only when the backend is configured. An
 * external-S3 bucket needs operator-managed IAM keys on the request; this sheet
 * does not ask for them, so it surfaces the runtime's typed refusal instead of
 * fabricating a key.
 */
export function CreateBucketSheet({
    open,
    onOpenChange,
    onCreated,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onCreated: (bucket: ServicesStorageBucketView) => void
}) {
    const choices = useStorageProjectChoices()
    const form = useFormState({
        initial: {
            projectId: NO_PROJECT,
            name: '',
            prefix: '',
            region: '',
            retentionDays: '',
        },
        rules: {
            name: [
                rules.required('Enter a bucket name'),
                rules.slug(
                    'Use lowercase letters, digits and dashes, up to 63 characters'
                ),
            ],
            prefix: [rules.maxLength(512)],
            region: [rules.maxLength(64)],
        },
    })
    const create = useCreateStorageBucket((bucket) => {
        onCreated(bucket)
    })
    const [retentionError, setRetentionError] = useState<string | null>(null)

    function close(): void {
        form.reset()
        setRetentionError(null)
        onOpenChange(false)
    }

    function submit(): void {
        const retentionRaw = form.values.retentionDays.trim()
        const retention =
            retentionRaw === '' ? null : Number.parseInt(retentionRaw, 10)
        if (
            retention !== null &&
            (!Number.isInteger(retention) || retention < 1 || retention > 3650)
        ) {
            setRetentionError(
                'Retention must be a whole number of days from 1 to 3650.'
            )
            return
        }
        setRetentionError(null)
        const prefix = form.values.prefix.trim()
        const region = form.values.region.trim()
        const body: ServicesStorageBucketCreateInput = {
            name: form.values.name.trim(),
            ...(form.values.projectId === NO_PROJECT
                ? {}
                : { projectId: form.values.projectId }),
            ...(prefix === '' ? {} : { prefix }),
            ...(region === '' ? {} : { region }),
            ...(retention === null ? {} : { retentionDays: retention }),
        }
        create.mutate(body)
    }

    const noProjects =
        !choices.loading && !choices.failed && choices.options.length === 0

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
            }}
            title="New object-storage bucket"
            description="Provision a real S3-compatible bucket. The runtime creates the backend bucket and a bucket-scoped credential before it records the row as ready."
            submitLabel="Create bucket"
            pending={create.pending}
            submitDisabled={choices.failed}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit(submit)}
        >
            <InlineAlert
                tone="info"
                title="This provisions real infrastructure"
            >
                The runtime creates a bucket on the configured object store and
                seals a per-bucket credential. Creating a platform bucket needs
                a platform operator; a project bucket needs the owner or
                maintainer role.
            </InlineAlert>

            {create.error !== null && create.error !== undefined ? (
                <InlineAlert
                    tone="danger"
                    title={
                        isObjectStorageUnavailable(create.error)
                            ? 'Object storage is not configured'
                            : 'Could not create the bucket'
                    }
                >
                    {errorMessage(create.error)}
                    {isObjectStorageUnavailable(create.error) ? (
                        <>
                            {' '}
                            An operator must configure the OBJECT_STORAGE_*
                            environment before a bucket can be provisioned.
                        </>
                    ) : null}
                </InlineAlert>
            ) : null}

            {choices.failed ? (
                <InlineAlert tone="danger" title="Could not read the projects">
                    {errorMessage(choices.error)} Leave the project empty to ask
                    for a platform bucket, or open{' '}
                    <AppLink href={Groups()} className="underline">
                        Groups
                    </AppLink>{' '}
                    and retry.
                </InlineAlert>
            ) : null}

            {noProjects ? (
                <InlineAlert tone="warn" title="No project to place it in">
                    Leave the project empty for a platform bucket (operators
                    only), or create a project first.
                </InlineAlert>
            ) : null}

            <Field
                label="Project"
                hint="Leave it empty for a platform/global bucket, which only a platform operator may create."
            >
                <Select
                    value={form.values.projectId}
                    onValueChange={(value) => {
                        form.set('projectId', value)
                    }}
                    placeholder={
                        choices.loading
                            ? 'Reading projects…'
                            : 'Platform bucket (operators only)'
                    }
                    disabled={choices.loading || choices.failed}
                    options={[
                        {
                            value: NO_PROJECT,
                            label: 'Platform bucket (operators only)',
                        },
                        ...choices.options.map((option) => ({
                            value: option.value,
                            label: option.archived
                                ? `${option.label} (archived)`
                                : option.label,
                        })),
                    ]}
                />
            </Field>

            <Field
                label="Name"
                hint="Also the backend bucket name; lowercase letters, digits and dashes."
                error={form.error('name')}
                required
            >
                <TextInput
                    value={form.values.name}
                    placeholder="tenant-assets"
                    onChange={(event) => {
                        form.set('name', event.target.value)
                    }}
                />
            </Field>

            <Field
                label="Prefix"
                hint="Optional key namespace inside the bucket, like app or uploads."
                error={form.error('prefix')}
            >
                <TextInput
                    value={form.values.prefix}
                    placeholder="app"
                    onChange={(event) => {
                        form.set('prefix', event.target.value)
                    }}
                />
            </Field>

            <Field
                label="Region"
                hint="Optional; defaults to the platform's object-storage region."
                error={form.error('region')}
            >
                <TextInput
                    value={form.values.region}
                    placeholder="us-east-1"
                    onChange={(event) => {
                        form.set('region', event.target.value)
                    }}
                />
            </Field>

            <Field
                label="Retention in days"
                hint="Optional. A positive value is also written as a lifecycle expiration rule."
                error={retentionError ?? undefined}
            >
                <TextInput
                    inputMode="numeric"
                    value={form.values.retentionDays}
                    placeholder="30"
                    onChange={(event) => {
                        form.set('retentionDays', event.target.value)
                        setRetentionError(null)
                    }}
                />
            </Field>
        </FormSheet>
    )
}
