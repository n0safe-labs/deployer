'use client'

import { useState } from 'react'

import type {
    AccessPermission,
    AccessPermissionGroup,
    AccessRole,
    AccessRoleScopeOption,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Checkbox,
    Disclosure,
    errorMessage,
    Field,
    FormSheet,
    rules,
    SearchInput,
    Select,
    StatusMark,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    RISK_WORD,
    ROLE_NAME_PATTERN,
    roleSlug,
} from '@/domains/access/models/format'
import {
    useAccessCapabilities,
    useCreateRole,
    useRoleTemplateDiff,
    useRoleTemplates,
    useUpdateRole,
} from '@/domains/access/hooks'
import {
    illegalSelection,
    optionsForScope,
    permissionAllowedAtScope,
    refusalExplanation,
    roleScopeLabel,
    ROLE_SCOPES,
    scopeNeedsResource,
    type RoleScope,
} from '@/domains/access/models/role-model'
import {
    applyTemplateToDraft,
    diffTone,
    summarizeDiff,
    templateDiffFromSelection,
    type DiffKind,
    type PermissionDiff,
} from '@/domains/access/models/template-model'

import { StepUpNotice, useStepUpBlocked } from '../_components/step-up'

/** Destructive and secret-revealing capabilities are the ones to stop and read. */
const LOUD_RISK = new Set(['destructive', 'reveal'])

function RiskBadge({ risk }: { risk: string }) {
    return (
        <Badge
            className={
                LOUD_RISK.has(risk) ? 'border-fault text-fault' : undefined
            }
        >
            {RISK_WORD[risk] ?? risk}
        </Badge>
    )
}

function matches(entry: AccessPermission, query: string): boolean {
    if (query === '') return true
    const needle = query.toLowerCase()
    return [entry.label, entry.key, entry.description, entry.risk].some(
        (text) => text.toLowerCase().includes(needle)
    )
}

function sameSet(a: ReadonlySet<string>, b: readonly string[]): boolean {
    return a.size === b.length && b.every((key) => a.has(key))
}

/** One line of the diff: the kind as a word and shape, then the permissions it names. */
function DiffLine({
    kind,
    word,
    permissions,
}: {
    kind: DiffKind
    word: string
    permissions: readonly string[]
}) {
    if (permissions.length === 0) return null
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <StatusMark tone={diffTone(kind)} word={word} />
            {permissions.map((permission) => (
                <Badge key={permission} className="font-mono">
                    {permission}
                </Badge>
            ))}
        </div>
    )
}

function LocalDiff({ diff }: { diff: PermissionDiff }) {
    return (
        <div className="space-y-1.5">
            <p className="text-muted-foreground">
                {summarizeDiff(diff)} against the current selection.
            </p>
            <DiffLine kind="added" word="Add" permissions={diff.added} />
            <DiffLine kind="removed" word="Remove" permissions={diff.removed} />
            <DiffLine kind="retained" word="Keep" permissions={diff.retained} />
        </div>
    )
}

function scopeDescription(scope: RoleScope): string {
    switch (scope) {
        case 'global':
            return 'Applies everywhere; only the capabilities you hold globally can be granted.'
        case 'project':
            return 'Applies to one project and its environments; platform capabilities are refused.'
        case 'group':
            return 'Applies to one group and everything below it; platform capabilities are refused.'
        case 'environment':
            return 'Applies to one environment; project administration is refused.'
        case 'node':
            return 'Applies to one node; only node, cluster, registry and mesh capabilities are offered.'
    }
}

/**
 * Create a custom role, or edit one. The name cannot change once the role exists: accounts store
 * it. A permission the caller does not hold, or that this scope cannot grant, cannot be added.
 * Editing sends only what changed, so a field the caller may not touch is never re-sent.
 */
export function RoleEditor({
    role,
    catalog,
    scopeOptions,
    onClose,
}: {
    /** `null` creates a new role. */
    role: AccessRole | null
    catalog: readonly AccessPermissionGroup[]
    scopeOptions: readonly AccessRoleScopeOption[]
    onClose: () => void
}) {
    const caps = useAccessCapabilities()
    const blocked = useStepUpBlocked()
    const create = useCreateRole(onClose)
    const update = useUpdateRole(onClose)
    const creating = role === null
    // Until the name is typed by hand it follows the label, so most people never touch it.
    const [nameTouched, setNameTouched] = useState(false)
    const [scope, setScope] = useState<RoleScope>(role?.scope ?? 'global')
    const [resourceId, setResourceId] = useState(role?.resourceId ?? '')
    const [selected, setSelected] = useState<ReadonlySet<string>>(
        new Set(role?.permissions ?? [])
    )
    const [search, setSearch] = useState('')
    const [templateSlug, setTemplateSlug] = useState('')
    /** The template actually applied, so the create body records real provenance only. */
    const [appliedTemplate, setAppliedTemplate] = useState('')

    const viewerRank = caps.viewer?.rank ?? null
    const maxRank = Math.max(-1, (viewerRank ?? 11) - 1)
    const form = useFormState({
        initial: {
            label: role?.label ?? '',
            name: role?.name ?? '',
            rank: String(role?.rank ?? 0),
            description: role?.description ?? '',
        },
        rules: {
            label: [
                rules.minLength(2, 'Enter a label of at least 2 characters'),
                rules.maxLength(64, 'Use 64 characters or fewer'),
            ],
            ...(creating
                ? {
                      name: [
                          rules.matches(
                              ROLE_NAME_PATTERN,
                              'Use 2 to 32 characters: start with a lowercase letter, then letters, digits, dashes or underscores'
                          ),
                      ],
                  }
                : {}),
        },
        validate: (values) => {
            const rank = Number(values.rank)
            const errors: Record<string, string> = {}
            if (
                values.rank.trim() === '' ||
                !Number.isInteger(rank) ||
                rank < -1 ||
                rank > maxRank
            ) {
                errors.rank = `Enter a whole number from -1 to ${String(maxRank)}`
            }
            return errors
        },
    })

    const note = form.values.description.trim()
    const changed =
        role !== null &&
        (form.values.label.trim() !== role.label ||
            Number(form.values.rank) !== role.rank ||
            note !== (role.description ?? '') ||
            scope !== role.scope ||
            resourceId !== (role.resourceId ?? '') ||
            !sameSet(selected, role.permissions))

    const templatesQuery = useRoleTemplates(scope)
    const selectedTemplate = templatesQuery.data?.templates.find(
        (entry) => entry.slug === templateSlug
    )
    // Identity measures an existing role against the template; a new role has nothing to measure.
    const serverDiff = useRoleTemplateDiff(
        role === null || selectedTemplate === undefined ? '' : templateSlug,
        role?.id
    )
    const localDiff =
        creating && selectedTemplate !== undefined
            ? templateDiffFromSelection(selectedTemplate.permissions, selected)
            : null

    const query = search.trim()
    const searching = query !== ''
    const groups = catalog
        .map((group) => ({
            ...group,
            shown: group.permissions.filter((entry) => matches(entry, query)),
        }))
        .filter((group) => group.shown.length > 0)
    const illegal = illegalSelection(catalog, selected, scope)
    const availableForScope = optionsForScope(scope, scopeOptions)
    const resourceMissing =
        scopeNeedsResource(scope) && resourceId.trim() === ''

    const setMany = (keys: readonly string[], on: boolean) => {
        const next = new Set(selected)
        for (const key of keys) {
            if (on) next.add(key)
            else next.delete(key)
        }
        setSelected(next)
    }

    /**
     * Start over from a template: capabilities, scope and rank, with label/description as
     * defaults. Applying is an explicit button, never an automatic overwrite while typing.
     */
    const applyTemplate = () => {
        if (selectedTemplate === undefined) return
        const applied = applyTemplateToDraft(
            selectedTemplate,
            {
                scope,
                rank: Number.isFinite(Number(form.values.rank))
                    ? Number(form.values.rank)
                    : 0,
                label: form.values.label,
                description: form.values.description,
            },
            { maxRank }
        )
        if (applied.scope !== scope) setResourceId('')
        setScope(applied.scope)
        setSelected(new Set(applied.permissions ?? []))
        setAppliedTemplate(selectedTemplate.slug)
        form.setValues({
            ...form.values,
            label: applied.label,
            description: applied.description,
            rank: String(applied.rank),
            ...(creating && !nameTouched
                ? { name: roleSlug(applied.label) }
                : {}),
        })
    }

    const submit = form.submit((values) => {
        if (role !== null && !changed) return
        const label = values.label.trim()
        const rank = Number(values.rank)
        const permissions = [...selected]
        const description = values.description.trim()
        const targetResource =
            resourceId.trim() === '' ? null : resourceId.trim()
        if (role === null) {
            create.mutate({
                name: values.name,
                label,
                rank,
                description: description === '' ? null : description,
                scope,
                resourceId: targetResource,
                permissions,
                ...(appliedTemplate === ''
                    ? {}
                    : { template: appliedTemplate }),
            })
            return
        }
        update.mutate({
            params: { id: role.id },
            body: {
                ...(label === role.label ? {} : { label }),
                ...(rank === role.rank ? {} : { rank }),
                ...(description === (role.description ?? '')
                    ? {}
                    : { description: description === '' ? null : description }),
                ...(scope === role.scope ? {} : { scope }),
                ...(targetResource === role.resourceId
                    ? {}
                    : { resourceId: targetResource }),
                ...(sameSet(selected, role.permissions) ? {} : { permissions }),
            },
        })
    })

    const failure = create.error ?? update.error

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            size="lg"
            title={role === null ? 'New role' : `Edit role ${role.label}`}
            description={
                role === null
                    ? 'A role is a named set of capabilities at one scope. You can only grant what you hold yourself, at a rank below your own.'
                    : `Changes apply to everyone who holds ${role.name}. The name cannot change.`
            }
            submitLabel={creating ? 'Create role' : 'Save role'}
            onSubmit={submit}
            pending={create.pending || update.pending}
            submitDisabled={
                blocked ||
                (!creating && !changed) ||
                illegal.length > 0 ||
                resourceMissing
            }
            error={
                failure
                    ? refusalExplanation(failure) || errorMessage(failure)
                    : undefined
            }
        >
            <div className="space-y-4">
                <StepUpNotice quiet />
                {role !== null && role.template !== null ? (
                    <p className="text-muted-foreground text-sm">
                        Started from template "{role.template}". Editing
                        permissions does not change the template.
                    </p>
                ) : null}
                <Field
                    label="Start from a template"
                    hint="The server filters templates to the scope you chose. Applying the template replaces the capabilities and fills the rank, label and description defaults."
                    optional
                >
                    <div className="flex flex-wrap items-center gap-2">
                        <Select
                            aria-label="Start from a template"
                            value={templateSlug}
                            onValueChange={(value) => {
                                setTemplateSlug(value)
                                setAppliedTemplate('')
                            }}
                            placeholder="No template"
                            options={[
                                { value: '', label: 'No template' },
                                ...(templatesQuery.data?.templates ?? []).map(
                                    (entry) => ({
                                        value: entry.slug,
                                        label: entry.label,
                                        description:
                                            entry.description ?? entry.slug,
                                    })
                                ),
                            ]}
                        />
                        <Button
                            size="sm"
                            disabled={selectedTemplate === undefined}
                            onClick={applyTemplate}
                        >
                            Apply template
                        </Button>
                    </div>
                </Field>
                <Field
                    label="Label"
                    required
                    hint="How the role is named in lists and pickers, such as Release manager."
                    error={form.error('label')}
                >
                    <TextInput
                        {...form.bind('label')}
                        maxLength={64}
                        autoComplete="off"
                        onChange={(event) => {
                            const label = event.target.value
                            form.setValues({
                                label,
                                ...(creating && !nameTouched
                                    ? { name: roleSlug(label) }
                                    : {}),
                            })
                        }}
                    />
                </Field>
                {creating ? (
                    <Field
                        label="Name"
                        required
                        hint="The identifier stored on accounts and used by the API. It cannot change later."
                        error={form.error('name')}
                    >
                        <TextInput
                            {...form.bind('name')}
                            mono
                            maxLength={32}
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            onChange={(event) => {
                                setNameTouched(true)
                                form.set('name', event.target.value)
                            }}
                        />
                    </Field>
                ) : null}
                <Field label="Scope" required hint={scopeDescription(scope)}>
                    <Select
                        aria-label="Scope"
                        value={scope}
                        onValueChange={(value) => {
                            if (
                                value === 'global' ||
                                value === 'project' ||
                                value === 'environment' ||
                                value === 'node'
                            ) {
                                setScope(value)
                                setResourceId('')
                            }
                        }}
                        options={ROLE_SCOPES.map((value) => ({
                            value,
                            label: roleScopeLabel(value),
                            description: scopeDescription(value),
                        }))}
                    />
                </Field>
                {scopeNeedsResource(scope) ? (
                    <Field
                        label={`${roleScopeLabel(scope)} resource`}
                        required
                        hint={
                            availableForScope.length === 0
                                ? `No ${roleScopeLabel(scope).toLowerCase()} was read. Enter its id, or reload once the service answers.`
                                : 'The grant is limited to this resource.'
                        }
                    >
                        {availableForScope.length > 0 ? (
                            <Select
                                aria-label={`${roleScopeLabel(scope)} resource`}
                                value={resourceId}
                                onValueChange={setResourceId}
                                placeholder={`Choose a ${roleScopeLabel(scope).toLowerCase()}`}
                                options={availableForScope.map((option) => ({
                                    value: option.id,
                                    label: option.label,
                                }))}
                            />
                        ) : (
                            <TextInput
                                value={resourceId}
                                onChange={(event) => {
                                    setResourceId(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder={`${roleScopeLabel(scope).toLowerCase()} id`}
                            />
                        )}
                    </Field>
                ) : null}
                {resourceMissing ? (
                    <p className="text-fault text-sm">
                        Choose the {roleScopeLabel(scope).toLowerCase()} this
                        role applies to.
                    </p>
                ) : null}
                <Field
                    label="Description"
                    hint="What the role is for. Shown in the roles list."
                    error={form.error('description')}
                    optional
                >
                    <Textarea
                        {...form.bind('description')}
                        rows={2}
                        maxLength={280}
                    />
                </Field>
                <Field
                    label="Rank"
                    required
                    hint={`A whole number from -1 to ${String(maxRank)}. A role can only manage people and roles of a lower rank.${viewerRank === null ? '' : ` Yours is ${String(viewerRank)}, so a role must rank below it.`}`}
                    error={form.error('rank')}
                >
                    <TextInput
                        {...form.bind('rank')}
                        type="number"
                        inputMode="numeric"
                        min={-1}
                        max={maxRank}
                        step={1}
                        className="max-w-32"
                    />
                </Field>

                {selectedTemplate === undefined ? null : (
                    <div className="border-border space-y-2 rounded-lg border p-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-medium">
                                Against {selectedTemplate.label}
                            </p>
                            <Badge>
                                {selectedTemplate.system
                                    ? 'System template'
                                    : 'Stored template'}
                            </Badge>
                        </div>
                        {creating ? (
                            localDiff === null ? null : (
                                <LocalDiff diff={localDiff} />
                            )
                        ) : serverDiff.isPending ? (
                            <p className="text-muted-foreground">
                                Measuring {role?.label ?? 'the role'} against
                                the template…
                            </p>
                        ) : serverDiff.isError ? (
                            <p className="text-muted-foreground">
                                Couldn’t measure the role against the template.
                                The server refuses what you may not grant when
                                you save, with its reason.
                            </p>
                        ) : serverDiff.data === undefined ? null : (
                            <div className="space-y-1.5">
                                <p className="text-muted-foreground">
                                    {summarizeDiff(serverDiff.data)} against the
                                    role’s live capabilities.
                                </p>
                                <DiffLine
                                    kind="added"
                                    word="Add"
                                    permissions={serverDiff.data.added}
                                />
                                <DiffLine
                                    kind="removed"
                                    word="Remove"
                                    permissions={serverDiff.data.removed}
                                />
                                <DiffLine
                                    kind="retained"
                                    word="Keep"
                                    permissions={serverDiff.data.retained}
                                />
                                {serverDiff.data.refused.length === 0 ? null : (
                                    <div className="border-fault/40 bg-fault/5 mt-2 rounded-lg border p-2">
                                        <p className="font-medium">
                                            The server refuses{' '}
                                            {String(
                                                serverDiff.data.refused.length
                                            )}{' '}
                                            of these permissions
                                        </p>
                                        <ul className="mt-1 space-y-1">
                                            {serverDiff.data.refused.map(
                                                (entry) => (
                                                    <li key={entry.permission}>
                                                        <span className="font-mono text-xs">
                                                            {entry.permission}
                                                        </span>
                                                        : {entry.reason}
                                                    </li>
                                                )
                                            )}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                <div className="space-y-3">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <p className="font-medium">Capabilities</p>
                            <p className="text-muted-foreground text-sm">
                                {String(selected.size)} selected. A greyed
                                capability is one you do not hold, or that this
                                scope cannot grant.
                            </p>
                        </div>
                        <SearchInput
                            className="w-full sm:w-56"
                            aria-label="Search capabilities"
                            placeholder="Search capabilities"
                            value={search}
                            onValueChange={setSearch}
                            debounceMs={150}
                            // Enter here filters; it must not submit the role form around it.
                            onKeyDown={(event) => {
                                if (event.key === 'Enter')
                                    event.preventDefault()
                            }}
                        />
                    </div>
                    {illegal.length > 0 ? (
                        <div className="border-fault/40 bg-fault/5 rounded-lg border p-3 text-sm">
                            <p className="font-medium">
                                {String(illegal.length)} selected{' '}
                                {illegal.length === 1
                                    ? 'capability is'
                                    : 'capabilities are'}{' '}
                                not allowed at{' '}
                                {roleScopeLabel(scope).toLowerCase()} scope.
                            </p>
                            <p className="text-muted-foreground">
                                {illegal
                                    .slice(0, 6)
                                    .map((row) => row.key)
                                    .join(', ')}
                                {illegal.length > 6 ? '…' : ''}
                            </p>
                            <Button
                                size="sm"
                                className="mt-2"
                                onClick={() => {
                                    setMany(
                                        illegal.map((row) => row.key),
                                        false
                                    )
                                }}
                            >
                                Remove them
                            </Button>
                        </div>
                    ) : null}
                    {groups.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {searching
                                ? `No capability matches “${query}”. Try a resource name such as project, or a word such as delete.`
                                : 'The platform declared no capabilities to choose from.'}
                        </p>
                    ) : null}
                    {groups.map((group) => {
                        const count = group.permissions.filter((entry) =>
                            selected.has(entry.key)
                        ).length
                        const grantable = group.shown
                            .filter(
                                (entry) =>
                                    entry.grantable &&
                                    permissionAllowedAtScope(entry, scope)
                            )
                            .map((entry) => entry.key)
                        const picked = group.shown
                            .filter((entry) => selected.has(entry.key))
                            .map((entry) => entry.key)
                        return (
                            <Disclosure
                                key={`${group.resource}-${String(searching)}`}
                                title={group.label}
                                meta={`${String(count)} of ${String(group.permissions.length)}`}
                                defaultOpen={searching || count > 0}
                            >
                                <div className="space-y-3">
                                    <div className="flex flex-wrap gap-2">
                                        <Button
                                            size="sm"
                                            disabled={grantable.every((key) =>
                                                selected.has(key)
                                            )}
                                            onClick={() => {
                                                setMany(grantable, true)
                                            }}
                                        >
                                            Select all you can grant
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            disabled={picked.length === 0}
                                            onClick={() => {
                                                setMany(picked, false)
                                            }}
                                        >
                                            Clear
                                        </Button>
                                    </div>
                                    {group.shown.map((entry) => {
                                        const checked = selected.has(entry.key)
                                        const atScope =
                                            permissionAllowedAtScope(
                                                entry,
                                                scope
                                            )
                                        return (
                                            <Checkbox
                                                key={entry.key}
                                                checked={checked}
                                                disabled={
                                                    (!entry.grantable ||
                                                        !atScope) &&
                                                    !checked
                                                }
                                                onCheckedChange={(next) => {
                                                    setMany([entry.key], next)
                                                }}
                                                label={
                                                    <span className="flex flex-wrap items-center gap-2">
                                                        {entry.label}
                                                        <RiskBadge
                                                            risk={entry.risk}
                                                        />
                                                    </span>
                                                }
                                                description={
                                                    !atScope
                                                        ? `${entry.key}. Not available at ${roleScopeLabel(scope).toLowerCase()} scope.`
                                                        : entry.grantable ||
                                                            checked
                                                          ? `${entry.key}. ${entry.description}`
                                                          : `${entry.key}. You can’t grant this: you don’t hold it, or only the system may.`
                                                }
                                            />
                                        )
                                    })}
                                </div>
                            </Disclosure>
                        )
                    })}
                </div>
            </div>
        </FormSheet>
    )
}
