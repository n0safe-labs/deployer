'use client'

import { useState } from 'react'

import type { AccessApiKey, AccessRoleOption } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    SegmentedControl,
    Select,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    useMintKey,
    useKeyScopeEnvironments,
    useKeyScopeProjects,
    useRoleCatalogue,
} from '@/domains/access/hooks'
import {
    buildCreateKeyPayload,
    defaultKeyScope,
    parseAllowlistInput,
    type KeyScopeType,
} from '@/domains/access/models/key-model'
import { KEY_COPY } from '@/domains/access/models/key-copy'
import { expiryPresets } from '@/domains/access-extras/model'

const SCOPE_OPTIONS = [
    { value: 'platform', label: 'Whole account' },
    { value: 'project', label: 'One project' },
    { value: 'environment', label: 'One environment' },
] as const

type ScopeType = (typeof SCOPE_OPTIONS)[number]['value']

/** `Tue 23 Dec 2026`: the day a key stops working, in the reader's own calendar. */
function expiryDay(days: number): string {
    const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    return date.toLocaleDateString(undefined, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    })
}

/**
 * Create an API key. The key acts as the person who creates it, limited to the role they pick (it
 * can never do more than the role allows, nor more than they can); it stops working on the day
 * they choose. The secret is shown once by the caller's dialog.
 */
export function CreateKeySheet({
    roles,
    maxExpiryDays,
    onClose,
    onMinted,
}: {
    /** Roles ranked below the caller. */
    roles: readonly AccessRoleOption[]
    maxExpiryDays: number
    onClose: () => void
    onMinted: (key: string, apiKey: AccessApiKey) => void
}) {
    const catalogue = useRoleCatalogue()
    const projects = useKeyScopeProjects()
    const [scopeChoice, setScopeChoice] = useState<KeyScopeType | null>(null)
    const [scopeProjectId, setScopeProjectId] = useState('')
    const [scopeEnvironmentId, setScopeEnvironmentId] = useState('')
    const [allowlistText, setAllowlistText] = useState('')
    const projectItems = projects.data?.items ?? []
    // Least privilege first, and never a silent platform default: the narrowest scope the
    // person can actually choose is preselected (environment, then project, then platform).
    const scopeDefault = defaultKeyScope(projectItems)
    const scopeType: ScopeType = scopeChoice ?? scopeDefault.type
    const effectiveProjectId =
        scopeProjectId !== '' ? scopeProjectId : (scopeDefault.projectId ?? '')
    const environments = useKeyScopeEnvironments(
        scopeType === 'environment' ? effectiveProjectId : ''
    )
    const environmentItems = environments.data?.environments ?? []
    const effectiveEnvironmentId =
        scopeEnvironmentId !== ''
            ? scopeEnvironmentId
            : (environmentItems[0]?.id ?? '')
    const scopeProblem =
        scopeType === 'platform'
            ? undefined
            : effectiveProjectId === ''
              ? 'Choose the project this key is for'
              : scopeType === 'environment' && effectiveEnvironmentId === ''
                ? 'Choose the environment this key is for'
                : undefined
    const presets = expiryPresets(maxExpiryDays)
    // Least privilege first: the lowest-ranked role unless the person picks another.
    const defaultRole =
        [...roles].sort((a, b) => a.rank - b.rank)[0]?.name ?? ''
    const form = useFormState({
        initial: {
            name: '',
            role: '',
            expiry: presets[0]?.value ?? 'never',
        },
        rules: {
            name: [
                rules.required(
                    'Name the key after what uses it, such as ci-deploy'
                ),
                rules.maxLength(80, 'Use 80 characters or fewer'),
            ],
        },
        validate: (values) => ({
            ...((values.role || defaultRole) === ''
                ? { role: 'Choose a role' }
                : {}),
            ...(!presets.some((preset) => preset.value === values.expiry)
                ? { expiry: 'Choose when the key expires' }
                : {}),
        }),
    })
    const mint = useMintKey((key, apiKey) => {
        onMinted(key, apiKey)
        onClose()
    })

    const chosenRole = form.values.role || defaultRole
    const capabilities =
        catalogue.data?.roles.find((entry) => entry.name === chosenRole)
            ?.permissions ?? null
    const chosenExpiry = presets.find(
        (preset) => preset.value === form.values.expiry
    )

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Create an API key"
            description="For a script or a CI job. The key is shown once, so copy it as soon as it is created."
            submitLabel="Create API key"
            onSubmit={form.submit((values) => {
                if (scopeProblem !== undefined) return
                const preset = presets.find(
                    (entry) => entry.value === values.expiry
                )
                mint.mutate(
                    buildCreateKeyPayload({
                        name: values.name,
                        role: values.role,
                        defaultRole,
                        expiryDays: preset?.days,
                        maxExpiryDays,
                        scopeType,
                        projectId: effectiveProjectId,
                        environmentId: effectiveEnvironmentId,
                        ipAllowlist: parseAllowlistInput(allowlistText),
                    })
                )
            })}
            pending={mint.pending}
            submitDisabled={
                roles.length === 0 ||
                scopeProblem !== undefined ||
                projects.isPending
            }
            error={mint.error ? errorMessage(mint.error) : undefined}
        >
            <div className="space-y-4">
                <Field
                    label="Name"
                    required
                    hint="What it is for, such as ci-deploy. You will see this in the list and the audit log."
                    error={form.error('name')}
                >
                    <TextInput
                        {...form.bind('name')}
                        maxLength={80}
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Role ceiling"
                    required
                    hint="The most the key can do, and never more than you can. Only roles below your own are offered."
                    error={form.error('role')}
                >
                    <Select
                        value={chosenRole}
                        onValueChange={(role) => {
                            form.set('role', role)
                        }}
                        placeholder="Choose a role"
                        disabled={roles.length === 0}
                        options={roles.map((entry) => ({
                            value: entry.name,
                            label: entry.label,
                            description: `Rank ${String(entry.rank)}`,
                        }))}
                    />
                </Field>
                {capabilities !== null && chosenRole !== '' ? (
                    <p className="text-muted-foreground text-sm">
                        {capabilities.length === 0
                            ? 'This role grants no capabilities, so the key can sign in but do nothing.'
                            : `This role grants ${String(capabilities.length)} ${capabilities.length === 1 ? 'capability' : 'capabilities'}: ${capabilities.slice(0, 4).join(', ')}${capabilities.length > 4 ? ` and ${String(capabilities.length - 4)} more` : ''}.`}
                    </p>
                ) : null}
                <Field
                    label="Scope"
                    group
                    hint="The narrowest scope you can choose is selected first. A project or environment scope limits where the key can act; the role still caps what it can do there."
                >
                    <SegmentedControl
                        aria-label="Key scope"
                        value={scopeType}
                        onValueChange={(value) => {
                            const next = SCOPE_OPTIONS.find(
                                (option) => option.value === value
                            )
                            if (next !== undefined) {
                                setScopeChoice(next.value)
                                setScopeEnvironmentId('')
                            }
                        }}
                        options={SCOPE_OPTIONS.map((option) => ({
                            value: option.value,
                            label: option.label,
                        }))}
                    />
                </Field>
                {scopeType !== 'platform' ? (
                    <Field
                        label="Project"
                        required
                        error={
                            effectiveProjectId === ''
                                ? 'Choose the project this key is for'
                                : undefined
                        }
                    >
                        <Select
                            value={effectiveProjectId}
                            onValueChange={(value) => {
                                setScopeProjectId(value)
                                setScopeEnvironmentId('')
                            }}
                            placeholder="Choose a project"
                            options={projectItems.map((project) => ({
                                value: project.id,
                                label: project.name,
                            }))}
                        />
                    </Field>
                ) : null}
                {scopeType === 'environment' ? (
                    <Field
                        label="Environment"
                        required
                        error={
                            effectiveEnvironmentId === ''
                                ? 'Choose the environment this key is for'
                                : undefined
                        }
                    >
                        <Select
                            value={effectiveEnvironmentId}
                            onValueChange={setScopeEnvironmentId}
                            placeholder={
                                environments.isPending
                                    ? 'Loading environments'
                                    : 'Choose an environment'
                            }
                            options={environmentItems.map((environment) => ({
                                value: environment.id,
                                label: environment.name,
                            }))}
                        />
                    </Field>
                ) : null}
                <Field
                    label={KEY_COPY.allowlistLabel}
                    optional
                    hint={KEY_COPY.allowlistHint}
                >
                    <TextInput
                        value={allowlistText}
                        onChange={(event) => {
                            setAllowlistText(event.target.value)
                        }}
                        mono
                        autoComplete="off"
                        placeholder={KEY_COPY.allowlistPlaceholder}
                    />
                </Field>
                <Field
                    label="Expires"
                    required
                    group
                    hint={
                        chosenExpiry === undefined
                            ? undefined
                            : `The key stops working on ${expiryDay(chosenExpiry.days)}. Create a new one to carry on.`
                    }
                    error={form.error('expiry')}
                >
                    <SegmentedControl
                        aria-label="Expires"
                        value={form.values.expiry}
                        onValueChange={(value) => {
                            const next = presets.find(
                                (preset) => preset.value === value
                            )
                            if (next !== undefined)
                                form.set('expiry', next.value)
                        }}
                        options={presets.map((preset) => ({
                            value: preset.value,
                            label: preset.label,
                        }))}
                    />
                </Field>
                {chosenExpiry?.value === 'never' ? (
                    <InlineAlert
                        tone="warn"
                        title="A key that never expires is a standing risk"
                    >
                        If it leaks, it works until someone notices. The
                        identity service also caps every key at{' '}
                        {String(maxExpiryDays)} days, so this key will still
                        stop on {expiryDay(maxExpiryDays)}. Prefer 30 or 90 days
                        and replace the key on a schedule.
                    </InlineAlert>
                ) : null}
                {projects.isError ? (
                    <InlineAlert tone="warn" title="Projects not checked">
                        The project list could not be read, so only the
                        whole-account scope can be chosen. Reload the page to
                        try again before minting a narrow key.
                    </InlineAlert>
                ) : null}
                {roles.length === 0 ? (
                    <InlineAlert tone="warn" title="No role to offer">
                        Either the role list could not be read or no role ranks
                        below yours, so no key can be created from this account.
                    </InlineAlert>
                ) : null}
            </div>
        </FormSheet>
    )
}
