'use client'

import { Plus, Trash2 } from 'lucide-react'
import { useState, type Dispatch, type SetStateAction } from 'react'

import type {
    CdnCacheRule,
    CdnConfiguration,
} from '@deployer/bff-contracts/modules/cdn'
import {
    Button,
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    Select,
    Switch,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCdnStatus, useSaveCdnConfiguration } from '@/domains/cdn/hooks'
import {
    CDN_PROVIDERS,
    parseVaryHeaders,
    ttlLabel,
    varyHeadersText,
} from '@/domains/cdn/model'
import { useEdgeFunctionChoices } from '@/domains/edge/hooks'

const ORG = '__org__'

interface RuleDraft {
    readonly key: string
    pattern: string
    ttl: string
    cacheable: boolean
    vary: string
}

let ruleKey = 0

function draftOf(rule: CdnCacheRule): RuleDraft {
    ruleKey += 1
    return {
        key: `rule-${String(ruleKey)}`,
        pattern: rule.pattern,
        ttl: String(rule.ttlSeconds),
        cacheable: rule.cacheable,
        vary: varyHeadersText(rule.varyHeaders),
    }
}

/** Add or edit a CDN configuration. Mounted with a `key` per target. */
export function CdnConfigurationSheet({
    config,
    onClose,
}: {
    config: CdnConfiguration | null
    onClose: () => void
}) {
    const choices = useEdgeFunctionChoices()
    const status = useCdnStatus()
    const form = useFormState({
        initial: {
            host: config?.host ?? '',
            projectId: config?.projectId ?? ORG,
            provider: config?.provider ?? ('none' as const),
            defaultTtlSeconds: String(config?.defaultTtlSeconds ?? 3600),
            enabled: config?.enabled ?? true,
        },
        rules: {
            host: [rules.required('Enter the published hostname')],
        },
        validate: (values) => ({
            ...(config !== null || isHostname(values.host)
                ? {}
                : {
                      host: 'Enter a lowercase hostname such as www.example.com',
                  }),
            ...ttlIssue(values.defaultTtlSeconds),
        }),
    })
    const [drafts, setDrafts] = useState<RuleDraft[]>(() =>
        (config?.cacheRules ?? []).map(draftOf)
    )
    const [ruleIssue, setRuleIssue] = useState<string | null>(null)
    const save = useSaveCdnConfiguration(config, onClose)
    const credentialsMissing =
        form.values.provider === 'http' &&
        status.data?.providerConfigured === false

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={config ? `Edit ${config.host}` : 'Add CDN configuration'}
            description="Cache policy for a host the existing ingress already publishes. This screen never creates ingress or DNS."
            submitLabel={config ? 'Save configuration' : 'Add configuration'}
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : undefined}
            onSubmit={form.submit((values) => {
                const ttl = Number(values.defaultTtlSeconds)
                const rulesValue: CdnCacheRule[] = drafts.map((draft) => {
                    const vary = parseVaryHeaders(draft.vary)
                    return {
                        pattern: draft.pattern.trim(),
                        ttlSeconds: Number(draft.ttl),
                        cacheable: draft.cacheable,
                        ...(vary.length === 0 ? {} : { varyHeaders: vary }),
                    }
                })
                const issue = cacheRulesIssue(rulesValue)
                if (issue !== null) {
                    setRuleIssue(issue)
                    return
                }
                setRuleIssue(null)
                const policy = {
                    provider: values.provider,
                    defaultTtlSeconds: ttl,
                    cacheRules: rulesValue,
                    enabled: values.enabled,
                }
                if (config === null) {
                    save.mutate({
                        ...policy,
                        host: values.host.trim().toLowerCase(),
                        projectId:
                            values.projectId === ORG ? null : values.projectId,
                    })
                    return
                }
                save.mutate({
                    ...policy,
                    expectedRowVersion: config.rowVersion,
                })
            })}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Host"
                    hint={
                        config
                            ? 'The host is immutable; delete and recreate to change it.'
                            : 'A hostname from the active ingress publications.'
                    }
                    error={form.error('host')}
                    required
                >
                    <TextInput
                        {...(config
                            ? {
                                  value: config.host,
                                  readOnly: true,
                                  name: 'host',
                              }
                            : form.bind('host'))}
                        mono
                        placeholder="www.example.com"
                        autoComplete="off"
                    />
                </Field>
                <Field label="Provider">
                    <Select
                        value={form.values.provider}
                        onValueChange={(value) => {
                            form.set(
                                'provider',
                                value as (typeof CDN_PROVIDERS)[number]['value']
                            )
                        }}
                        options={CDN_PROVIDERS.map((provider) => ({
                            value: provider.value,
                            label: provider.label,
                            description: provider.hint,
                        }))}
                    />
                </Field>
            </div>

            {config === null ? (
                <Field
                    label="Project"
                    hint="Organization-wide, or scoped to one project."
                >
                    <Select
                        value={form.values.projectId}
                        onValueChange={(value) => {
                            form.set('projectId', value)
                        }}
                        options={[
                            { value: ORG, label: 'Organization-wide' },
                            ...choices.projectOptions,
                        ]}
                    />
                </Field>
            ) : null}

            {form.values.provider === 'none' ? (
                <InlineAlert tone="warn" title="Declarative only">
                    No purge is sent while the provider is “Declarative only”.
                    The policy is stored for review; the screen never shows it
                    as active.
                </InlineAlert>
            ) : null}
            {credentialsMissing ? (
                <InlineAlert tone="warn" title="Credentials absent">
                    The HTTP provider is selected but CDN_PURGE_ENDPOINT and
                    CDN_PURGE_TOKEN are not configured. Every purge will be
                    recorded as not sent.
                </InlineAlert>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Default TTL (seconds)"
                    hint={`${ttlLabel(Number(form.values.defaultTtlSeconds) || 0)} when no rule matches. 0 = do not cache.`}
                    error={form.error('defaultTtlSeconds')}
                >
                    <TextInput
                        {...form.bind('defaultTtlSeconds')}
                        type="number"
                        inputMode="numeric"
                    />
                </Field>
                <div className="flex items-end pb-2">
                    <Switch
                        checked={form.values.enabled}
                        onCheckedChange={(checked) => {
                            form.set('enabled', checked)
                        }}
                        label="Enabled"
                        description="Disabled configurations keep their policy and send no purge."
                    />
                </div>
            </div>

            <div className="border-border border-t pt-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                    <p className="text-sm font-medium">Cache rules</p>
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                            ruleKey += 1
                            setDrafts((current) => [
                                ...current,
                                {
                                    key: `rule-${String(ruleKey)}`,
                                    pattern: '/',
                                    ttl: String(
                                        Number(form.values.defaultTtlSeconds) ||
                                            3600
                                    ),
                                    cacheable: true,
                                    vary: '',
                                },
                            ])
                        }}
                    >
                        <Plus aria-hidden />
                        Add rule
                    </Button>
                </div>
                {ruleIssue === null ? null : (
                    <InlineAlert tone="warn" title="Rule problem">
                        {ruleIssue}
                    </InlineAlert>
                )}
                {drafts.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No rule: the default TTL applies to every path.
                    </p>
                ) : (
                    <div className="flex flex-col gap-3">
                        {drafts.map((draft) => (
                            <div
                                key={draft.key}
                                className="grid items-end gap-3 sm:grid-cols-[1.4fr_0.6fr_auto_1fr_auto]"
                            >
                                <Field label="Pattern" hideLabel>
                                    <TextInput
                                        value={draft.pattern}
                                        mono
                                        aria-label="Cache rule pattern"
                                        onChange={(event) => {
                                            updateDraft(setDrafts, draft.key, {
                                                pattern: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field label="TTL (s)" hideLabel>
                                    <TextInput
                                        value={draft.ttl}
                                        type="number"
                                        inputMode="numeric"
                                        aria-label="Cache rule TTL in seconds"
                                        onChange={(event) => {
                                            updateDraft(setDrafts, draft.key, {
                                                ttl: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Switch
                                    checked={draft.cacheable}
                                    onCheckedChange={(checked) => {
                                        updateDraft(setDrafts, draft.key, {
                                            cacheable: checked,
                                        })
                                    }}
                                    label="Cacheable"
                                />
                                <Field label="Vary headers" hideLabel>
                                    <TextInput
                                        value={draft.vary}
                                        aria-label="Vary headers, comma separated"
                                        placeholder="accept-encoding, accept-language"
                                        onChange={(event) => {
                                            updateDraft(setDrafts, draft.key, {
                                                vary: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    aria-label="Remove cache rule"
                                    onClick={() => {
                                        setDrafts((current) =>
                                            current.filter(
                                                (entry) =>
                                                    entry.key !== draft.key
                                            )
                                        )
                                    }}
                                >
                                    <Trash2 aria-hidden />
                                </Button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </FormSheet>
    )
}

function updateDraft(
    setDrafts: Dispatch<SetStateAction<RuleDraft[]>>,
    key: string,
    patch: Partial<RuleDraft>
): void {
    setDrafts((current) =>
        current.map((draft) =>
            draft.key === key ? { ...draft, ...patch } : draft
        )
    )
}

function cacheRulesIssue(rulesValue: readonly CdnCacheRule[]): string | null {
    const seen = new Set<string>()
    for (const rule of rulesValue) {
        if (!rule.pattern.startsWith('/')) {
            return `Rule "${rule.pattern}" must start with /.`
        }
        if (
            !Number.isInteger(rule.ttlSeconds) ||
            rule.ttlSeconds < 0 ||
            rule.ttlSeconds > 31_536_000
        ) {
            return `Rule "${rule.pattern}" needs a whole number of seconds between 0 and 31536000.`
        }
        if (seen.has(rule.pattern)) {
            return `Rule "${rule.pattern}" appears more than once.`
        }
        seen.add(rule.pattern)
    }
    return null
}

function ttlIssue(value: string): { defaultTtlSeconds?: string } {
    const number = Number(value)
    return Number.isInteger(number) && number >= 0 && number <= 31_536_000
        ? {}
        : {
              defaultTtlSeconds:
                  'Use a whole number of seconds between 0 and 31536000',
          }
}

function isHostname(value: string): boolean {
    return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
        value.trim().toLowerCase()
    )
}
