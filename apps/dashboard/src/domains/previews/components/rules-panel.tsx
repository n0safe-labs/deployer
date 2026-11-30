'use client'

import { useEffect, useMemo, useState } from 'react'

import { useProjectContext } from '@/domains/tree/use-project-groups'
import { PreviewBadge } from '@/mocks/preview-note'

import {
    Badge,
    Button,
    Checkbox,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    SkeletonCard,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { usePreviewRules, useSavePreviewRules } from '../hooks'
import { type PreviewProtection, type PreviewRules } from '../mock-data'
import {
    matchesAnyBranch,
    renderUrlPattern,
    toTtlOption,
    TTL_OPTIONS,
    validateUrlPattern,
} from '../model'

import { ChipsInput, OverridesEditor, overridesValid } from './list-inputs'

const MAX_COMFORTABLE = 10
const MAX_ALLOWED = 50

const PROTECTION: { value: PreviewProtection; label: string; description: string }[] = [
    { value: 'none', label: 'No protection', description: 'Anyone with the address can open it.' },
    { value: 'password', label: 'Shared password', description: 'Visitors enter one password.' },
    { value: 'signin', label: 'Sign-in required', description: 'Only people with access to this project.' },
]

function toProtection(value: string): PreviewProtection {
    return PROTECTION.find((option) => option.value === value)?.value ?? 'none'
}

/**
 * The project's preview rules: when previews appear, what they contain, how long they live and
 * who can open them. Sample data: saving keeps the rules until the page is reloaded.
 */
export function RulesPanel({ projectId }: { projectId: string }) {
    const project = useProjectContext(projectId)
    const rules = usePreviewRules(projectId)
    const saved = rules.data
    const [draft, setDraft] = useState<PreviewRules | null>(null)
    const [branchTry, setBranchTry] = useState('')

    useEffect(() => {
        if (saved !== undefined && draft === null) setDraft(saved)
    }, [saved, draft])

    const save = useSavePreviewRules(projectId, (next) => {
        setDraft(next)
    })

    const services = project.services
    const baseDomain = project.baseDomain
    const dirty = useMemo(
        () => draft !== null && saved !== undefined && JSON.stringify(draft) !== JSON.stringify(saved),
        [draft, saved]
    )

    if (rules.isError && saved === undefined) {
        return (
            <Panel title="Preview rules" padded>
                <ReadError what="the preview rules" onRetry={() => void rules.refetch()} />
            </Panel>
        )
    }
    if (draft === null || saved === undefined) {
        return (
            <Panel title="Preview rules" padded>
                <SkeletonCard lines={6} />
            </Panel>
        )
    }

    const patch = (change: Partial<PreviewRules>) => {
        setDraft((current) => (current === null ? current : { ...current, ...change }))
    }

    const urlError = validateUrlPattern(draft.urlPattern)
    const limitError =
        draft.maxConcurrent < 1 || draft.maxConcurrent > MAX_ALLOWED
            ? `Enter a whole number from 1 to ${String(MAX_ALLOWED)}`
            : undefined
    const valid = urlError === null && limitError === undefined && overridesValid(draft.overrides)

    const exampleService = services[0]?.name ?? 'web'
    const example =
        urlError === null
            ? renderUrlPattern(draft.urlPattern, {
                  number: 123,
                  service: exampleService,
                  branch: 'feature/login',
                  domain: baseDomain ?? 'your-domain.example',
              })
            : null

    const selected = draft.serviceIds
    const toggleService = (id: string, on: boolean) => {
        const current = selected ?? services.map((service) => service.id)
        patch({
            serviceIds: on ? [...new Set([...current, id])] : current.filter((entry) => entry !== id),
        })
    }

    const tried = branchTry.trim()

    return (
        <Panel
            title="Preview rules"
            description="Applied to every pull request and branch of this project."
            padded
            meta={
                dirty ? (
                    <Badge>Unsaved changes</Badge>
                ) : undefined
            }
            actions={<PreviewBadge />}
            footer={
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                        disabled={!dirty || save.pending}
                        onClick={() => {
                            setDraft(saved)
                        }}
                    >
                        Discard changes
                    </Button>
                    <Button
                        variant="primary"
                        loading={save.pending}
                        disabled={!dirty || !valid}
                        onClick={() => {
                            save.mutate(draft)
                        }}
                    >
                        Save rules
                    </Button>
                </div>
            }
        >
            <div className="grid gap-8 lg:grid-cols-2">
                <div className="space-y-5">
                    <h3 className="text-base font-semibold">When a preview is created</h3>
                    <Switch
                        checked={draft.autoPullRequests}
                        onCheckedChange={(checked) => {
                            patch({ autoPullRequests: checked })
                        }}
                        label="Create a preview for every pull request"
                        description="Opened, updated and reopened pull requests build a preview."
                    />
                    <Switch
                        checked={draft.autoBranches}
                        onCheckedChange={(checked) => {
                            patch({ autoBranches: checked })
                        }}
                        label="Create a preview for matching branches"
                        description="Pushes to a branch that matches a pattern build a preview, with or without a pull request."
                    />
                    <Field
                        label="Branch patterns"
                        hint="Press Enter to add a pattern. * matches one path segment, ** matches several."
                    >
                        <ChipsInput
                            value={draft.branchPatterns}
                            onChange={(next) => {
                                patch({ branchPatterns: next })
                            }}
                            placeholder="feature/*"
                            disabled={!draft.autoBranches}
                        />
                    </Field>
                    {draft.autoBranches && draft.branchPatterns.length > 0 ? (
                        <Field
                            label="Try a branch name"
                            optional
                            hint={
                                tried === ''
                                    ? 'Type a branch to see whether it gets a preview.'
                                    : matchesAnyBranch(draft.branchPatterns, tried)
                                      ? `${tried} gets a preview.`
                                      : `${tried} does not match any pattern.`
                            }
                        >
                            <TextInput
                                mono
                                value={branchTry}
                                autoComplete="off"
                                placeholder="feature/login"
                                onChange={(event) => {
                                    setBranchTry(event.target.value)
                                }}
                            />
                        </Field>
                    ) : null}

                    <Field
                        label="Services included"
                        group
                        hint="A preview builds only the services you include."
                    >
                        <div className="space-y-2">
                            <Checkbox
                                checked={selected === null}
                                onCheckedChange={(checked) => {
                                    patch({ serviceIds: checked ? null : [] })
                                }}
                                label="Every service in the project"
                            />
                            {project.pending ? (
                                <p className="text-muted-foreground text-sm">Loading services…</p>
                            ) : services.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    This group has no service to choose yet. Add one first.
                                </p>
                            ) : (
                                <ul className="border-border space-y-2 border-l pl-4">
                                    {services.map((service) => (
                                        <li key={service.id}>
                                            <Checkbox
                                                checked={selected === null || selected.includes(service.id)}
                                                disabled={selected === null}
                                                onCheckedChange={(checked) => {
                                                    toggleService(service.id, checked)
                                                }}
                                                label={service.name}
                                            />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </Field>
                </div>

                <div className="space-y-5">
                    <h3 className="text-base font-semibold">How long it lives</h3>
                    <Field label="Time to live" hint="A preview is destroyed after this long unless you extend it.">
                        <Select
                            value={draft.ttl}
                            onValueChange={(next) => {
                                patch({ ttl: toTtlOption(next) })
                            }}
                            options={TTL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                        />
                    </Field>
                    <Switch
                        checked={draft.destroyOnClose}
                        onCheckedChange={(checked) => {
                            patch({ destroyOnClose: checked })
                        }}
                        label="Destroy when the pull request is merged or closed"
                        description="Frees the address and the resources at once, before the time to live ends."
                    />
                    <Field
                        label="Most previews at the same time"
                        hint="When the limit is reached, the oldest preview is destroyed to make room."
                        error={limitError}
                    >
                        <TextInput
                            inputMode="numeric"
                            className="max-w-24"
                            value={draft.maxConcurrent === 0 ? '' : String(draft.maxConcurrent)}
                            onChange={(event) => {
                                patch({ maxConcurrent: Number(event.target.value.replace(/\D/g, '')) })
                            }}
                        />
                    </Field>
                    {draft.maxConcurrent > MAX_COMFORTABLE && draft.maxConcurrent <= MAX_ALLOWED ? (
                        <InlineAlert tone="warn" title="This is a lot of previews">
                            Each preview runs its own copy of the services it includes. More than{' '}
                            {MAX_COMFORTABLE} at once can use up memory on the node. Lower the limit or
                            include fewer services.
                        </InlineAlert>
                    ) : null}

                    <h3 className="pt-3 text-base font-semibold">Address</h3>
                    <Field
                        label="Address pattern"
                        hint="Tokens: {number}, {service}, {branch}, {domain}."
                        error={urlError ?? undefined}
                    >
                        <TextInput
                            mono
                            value={draft.urlPattern}
                            autoComplete="off"
                            onChange={(event) => {
                                patch({ urlPattern: event.target.value })
                            }}
                        />
                    </Field>
                    <p className="text-sm" aria-live="polite">
                        <span className="text-muted-foreground">Example: </span>
                        {example === null ? (
                            <span className="text-muted-foreground">fix the pattern to see an address</span>
                        ) : (
                            <span className="font-mono break-all">{example}</span>
                        )}
                    </p>
                    {baseDomain === null && !project.pending ? (
                        <InlineAlert tone="info" title="No base domain yet">
                            This project has no base domain, so the example uses a placeholder. Set one in the
                            project settings to get real addresses.
                        </InlineAlert>
                    ) : null}
                </div>

                <div className="space-y-5">
                    <h3 className="text-base font-semibold">What a preview runs with</h3>
                    <Switch
                        checked={draft.copyVariables}
                        onCheckedChange={(checked) => {
                            patch({ copyVariables: checked })
                        }}
                        label="Copy production variables"
                        description="A preview starts with the production values. Use overrides for what must differ, such as a test database."
                    />
                    <Field label="Overrides" group hint="Applied after the copy, to every preview of this project.">
                        <OverridesEditor
                            value={draft.overrides}
                            onChange={(next) => {
                                patch({ overrides: next })
                            }}
                        />
                    </Field>
                </div>

                <div className="space-y-5">
                    <h3 className="text-base font-semibold">Who can open it</h3>
                    <Field
                        label="Protection"
                        hint={PROTECTION.find((option) => option.value === draft.protection)?.description}
                    >
                        <Select
                            value={draft.protection}
                            onValueChange={(next) => {
                                patch({ protection: toProtection(next) })
                            }}
                            options={PROTECTION.map((option) => ({ value: option.value, label: option.label }))}
                        />
                    </Field>
                    <Switch
                        checked={draft.requireApproval}
                        onCheckedChange={(checked) => {
                            patch({ requireApproval: checked })
                        }}
                        label="Require approval before the first deploy"
                        description="Pull requests from outside contributors wait for someone on the project to approve the build."
                    />
                    <Switch
                        checked={draft.commentOnPullRequest}
                        onCheckedChange={(checked) => {
                            patch({ commentOnPullRequest: checked })
                        }}
                        label="Comment on the pull request with the address"
                        description="One comment, updated on every push."
                    />
                </div>
            </div>
        </Panel>
    )
}
