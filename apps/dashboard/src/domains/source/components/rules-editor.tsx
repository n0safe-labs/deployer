'use client'

import { Plus, Trash2 } from 'lucide-react'

import {
    Button,
    Checkbox,
    Disclosure,
    Field,
    InlineAlert,
    Select,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    CONCURRENCIES,
    DEPLOY_STRATEGIES,
    RELEASE_MODES,
    RULE_ACTIONS,
    RULE_EVENTS,
    TIMEZONES,
    cronProblem,
    describeReleasePolicy,
    describeRule,
    newRule,
    newWebhook,
    newWindow,
    releaseModesFor,
    releasePolicyProblems,
    releaseSettingsFromPolicy,
    releaseSettingsProblems,
    ruleEventsFor,
    savedReleaseSettingsOf,
    type DeployRule,
    type FreezeWindow,
    type InboundWebhook,
    type ReleaseMode,
    type ReleasePolicy,
    type RuleAction,
    type RuleEvent,
} from '../models/rules'

import type { SourceDecl } from '../model'
import type { RunnerKind } from '../models/runner'

function asAction(value: string, fallback: RuleAction): RuleAction {
    return RULE_ACTIONS.some((entry) => entry.value === value)
        ? (value as RuleAction)
        : fallback
}
function asEvent(value: string, fallback: RuleEvent): RuleEvent {
    return RULE_EVENTS.some((entry) => entry.value === value)
        ? (value as RuleEvent)
        : fallback
}

function lines(text: string): string[] {
    return text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
}

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

/**
 * The release rules of one component: when a release starts, what it deploys to, and
 * what it runs around the deploy.
 *
 * The modes are the six ways a team ships. Choosing one shows only the questions that
 * mode asks; a single push-to-main is one line, while the rule list can express
 * "deploy main, preview feature branches, skip tags that are not releases". The
 * webhook list is its own mode because an incoming call is a different trust boundary.
 */
export function ReleasePolicyEditor({
    source,
    policy,
    onChange,
    environments = [],
    stateful = false,
    runnerKind,
    savedSettings,
    onSaveSettings,
}: {
    source: SourceDecl
    policy: ReleasePolicy
    onChange: (next: ReleasePolicy) => void
    environments?: readonly string[]
    stateful?: boolean
    runnerKind?: RunnerKind
    savedSettings?: Readonly<Record<string, unknown>>
    onSaveSettings?: (set: Record<string, unknown>) => void
}) {
    const modes = releaseModesFor(source)
    const events = ruleEventsFor(source)
    const problems = releasePolicyProblems(policy, source, {
        environments,
        stateful,
        ...(runnerKind === undefined ? {} : { runnerKind }),
    })
    const saved =
        savedSettings === undefined
            ? null
            : savedReleaseSettingsOf(savedSettings)
    const settingsToSave = releaseSettingsFromPolicy(policy)
    const saveProblems =
        savedSettings === undefined
            ? []
            : releaseSettingsProblems(settingsToSave)
    const set = (patch: Partial<ReleasePolicy>) => {
        onChange({ ...policy, ...patch })
    }
    const updateRule = (id: string, patch: Partial<DeployRule>) => {
        set({
            rules: policy.rules.map((rule) =>
                rule.id === id ? { ...rule, ...patch } : rule
            ),
        })
    }
    const updateHook = (id: string, patch: Partial<InboundWebhook>) => {
        set({
            webhooks: policy.webhooks.map((hook) =>
                hook.id === id ? { ...hook, ...patch } : hook
            ),
        })
    }
    const scheduleProblem =
        policy.mode === 'schedule' ? cronProblem(policy.schedule) : null

    return (
        <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-[minmax(0,18rem)_1fr]">
                <Field
                    label="A deployment starts"
                    hint={
                        RELEASE_MODES.find(
                            (entry) => entry.value === policy.mode
                        )?.hint
                    }
                    group
                >
                    <Select
                        value={policy.mode}
                        onValueChange={(next) => {
                            if (!modes.some((entry) => entry.value === next))
                                return
                            set({ mode: next as ReleaseMode })
                        }}
                        options={modes.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                            description: entry.hint,
                        }))}
                    />
                </Field>
                <Field
                    label="Concurrent deployments"
                    hint={
                        CONCURRENCIES.find(
                            (entry) => entry.value === policy.concurrency
                        )?.hint
                    }
                    group
                >
                    <Select
                        value={policy.concurrency}
                        onValueChange={(next) => {
                            set({
                                concurrency:
                                    next === 'allow' || next === 'cancel'
                                        ? next
                                        : 'queue',
                            })
                        }}
                        options={CONCURRENCIES.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                            description: entry.hint,
                        }))}
                    />
                </Field>
            </div>

            {policy.mode === 'push' ? (
                <Field
                    label="Branch"
                    hint="A glob, such as main or release/*. Every push to a matching branch starts a deployment."
                    required
                >
                    <TextInput
                        value={policy.branch}
                        onChange={(event) => {
                            set({ branch: event.target.value.trim() })
                        }}
                        placeholder="main"
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {policy.mode === 'tag' ? (
                <Field
                    label="Tag pattern"
                    hint="A glob, such as v* or release-*. A matching tag or release starts a deployment."
                    required
                >
                    <TextInput
                        value={policy.tag}
                        onChange={(event) => {
                            set({ tag: event.target.value.trim() })
                        }}
                        placeholder="v*"
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {policy.mode === 'image' ? (
                <InlineAlert tone="info">
                    The platform watches the image tag and starts a deployment
                    when the digest behind it changes. Pinning the digest
                    instead means nothing moves until you change it.
                </InlineAlert>
            ) : null}

            {policy.mode === 'schedule' ? (
                <div className="grid gap-4 sm:grid-cols-[1fr_minmax(0,12rem)_minmax(0,14rem)]">
                    <Field
                        label="Schedule"
                        hint="Five fields: minute, hour, day of month, month, weekday."
                        required
                        {...(scheduleProblem === null
                            ? {}
                            : { error: scheduleProblem })}
                    >
                        <TextInput
                            value={policy.schedule}
                            onChange={(event) => {
                                set({ schedule: event.target.value })
                            }}
                            placeholder="0 3 * * *"
                            mono
                            autoComplete="off"
                        />
                    </Field>
                    <Field label="Time zone">
                        <Select
                            value={policy.timezone}
                            onValueChange={(next) => {
                                set({ timezone: next })
                            }}
                            options={TIMEZONES.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                        />
                    </Field>
                    <Field
                        label="If a run was missed"
                        hint="The scheduler may be behind after a restart or DST."
                    >
                        <Select
                            value={policy.catchUp}
                            onValueChange={(next) => {
                                set({
                                    catchUp:
                                        next === 'runOnce' ? 'runOnce' : 'skip',
                                })
                            }}
                            options={[
                                { value: 'skip', label: 'Skip it' },
                                { value: 'runOnce', label: 'Run it once' },
                            ]}
                        />
                    </Field>
                </div>
            ) : null}

            {policy.mode === 'webhook' ? (
                <WebhookList
                    hooks={policy.webhooks}
                    events={events}
                    onChange={(webhooks) => {
                        set({ webhooks })
                    }}
                    onUpdate={updateHook}
                    onAdd={() => {
                        set({ webhooks: [...policy.webhooks, newWebhook()] })
                    }}
                />
            ) : null}

            {policy.mode === 'rules' ? (
                <>
                    <RuleList
                        rules={policy.rules}
                        events={events}
                        hooks={policy.webhooks}
                        environments={environments}
                        stateful={stateful}
                        onChange={(rules) => {
                            set({ rules })
                        }}
                        onUpdate={updateRule}
                        onAdd={() => {
                            set({ rules: [...policy.rules, newRule(source)] })
                        }}
                    />
                    <Field
                        label="When no rule matches"
                        hint="A matching event that no rule claims. Skipping is the safe default."
                    >
                        <Select
                            value={policy.fallback}
                            onValueChange={(next) => {
                                set({
                                    fallback:
                                        next === 'deploy' ? 'deploy' : 'skip',
                                })
                            }}
                            options={[
                                {
                                    value: 'skip',
                                    label: 'Skip it',
                                    description:
                                        'Nothing is deployed. The event is recorded as skipped.',
                                },
                                {
                                    value: 'deploy',
                                    label: 'Deploy anyway',
                                    description:
                                        'The service deploys as it did before rules existed.',
                                },
                            ]}
                        />
                    </Field>
                </>
            ) : null}

            {policy.mode === 'rules' && policy.rules.length === 0 ? (
                <InlineAlert tone="warn">
                    A rules deployment needs at least one rule, or nothing will
                    ever start it.
                </InlineAlert>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-[1fr_minmax(0,10rem)]">
                <Checkbox
                    checked={policy.requireApproval}
                    onCheckedChange={(checked) => {
                        set({ requireApproval: checked })
                    }}
                    label="Require an approval before every deployment"
                    description="The deployment waits for a person with deployment permission, whatever started it."
                />
                {policy.requireApproval ? (
                    <Field label="Approvals" hint="Distinct people.">
                        <TextInput
                            value={String(policy.approvalsRequired)}
                            onChange={(event) => {
                                const next = Number(event.target.value.trim())
                                set({
                                    approvalsRequired: Number.isInteger(next)
                                        ? next
                                        : 1,
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                ) : null}
            </div>

            {saved === null ? null : (
                <div className="space-y-3">
                    <p className="text-muted-foreground text-sm">
                        Saved for this group: approvals{' '}
                        {saved.approvals ? 'on' : 'off'},{' '}
                        {plural(saved.approvers, 'approver', 'approvers')},{' '}
                        {plural(saved.windows.length, 'window', 'windows')}.
                    </p>
                    {saved.problems.length === 0 ? null : (
                        <InlineAlert
                            tone="warn"
                            title="The saved release settings need attention"
                        >
                            <ul className="list-disc space-y-1 pl-5">
                                {saved.problems.map((problem) => (
                                    <li key={problem}>{problem}</li>
                                ))}
                            </ul>
                        </InlineAlert>
                    )}
                    <Button
                        size="sm"
                        disabled={
                            onSaveSettings === undefined ||
                            saveProblems.length > 0
                        }
                        onClick={() => {
                            onSaveSettings?.(settingsToSave)
                        }}
                    >
                        Save release settings
                    </Button>
                </div>
            )}

            <Disclosure
                title="Deploy scripts"
                meta={
                    policy.scripts.before.trim() === '' &&
                    policy.scripts.after.trim() === '' &&
                    policy.scripts.onFailure.trim() === ''
                        ? 'None'
                        : 'Set'
                }
            >
                <div className="space-y-4">
                    <p className="text-muted-foreground text-sm">
                        Commands run in the built image, around the deploy. An
                        empty field is skipped. Use the same shell the service
                        runs.
                    </p>
                    <Field
                        label="Before the build"
                        hint="Runs before the image is built. A non-zero exit stops the deployment."
                        optional
                    >
                        <Textarea
                            value={policy.scripts.before}
                            onChange={(event) => {
                                set({
                                    scripts: {
                                        ...policy.scripts,
                                        before: event.target.value,
                                    },
                                })
                            }}
                            rows={2}
                            placeholder="npm run lint"
                            className="font-mono"
                        />
                    </Field>
                    <Field
                        label="After the new copies are healthy"
                        hint="Runs once the deployment is serving traffic. A failure is reported but does not roll back."
                        optional
                    >
                        <Textarea
                            value={policy.scripts.after}
                            onChange={(event) => {
                                set({
                                    scripts: {
                                        ...policy.scripts,
                                        after: event.target.value,
                                    },
                                })
                            }}
                            rows={2}
                            placeholder="npm run migrate"
                            className="font-mono"
                        />
                    </Field>
                    <Field
                        label="When the deployment fails"
                        hint="Runs after a failure, before anything is rolled back."
                        optional
                    >
                        <Textarea
                            value={policy.scripts.onFailure}
                            onChange={(event) => {
                                set({
                                    scripts: {
                                        ...policy.scripts,
                                        onFailure: event.target.value,
                                    },
                                })
                            }}
                            rows={2}
                            placeholder="curl -s $ALERT_WEBHOOK -d 'deployment failed'"
                            className="font-mono"
                        />
                    </Field>
                </div>
            </Disclosure>

            <Disclosure
                title="Deployment windows"
                meta={
                    policy.windows.length === 0
                        ? 'None'
                        : String(policy.windows.length)
                }
            >
                <WindowList
                    windows={policy.windows}
                    onChange={(windows) => {
                        set({ windows })
                    }}
                    onUpdate={(id, patch) => {
                        set({
                            windows: policy.windows.map((window) =>
                                window.id === id
                                    ? { ...window, ...patch }
                                    : window
                            ),
                        })
                    }}
                    onAdd={() => {
                        set({ windows: [...policy.windows, newWindow()] })
                    }}
                />
            </Disclosure>

            {problems.length > 0 ? (
                <InlineAlert tone="warn" title="Fix these deployment rules">
                    <ul className="list-disc space-y-1 pl-5">
                        {problems.map((problem) => (
                            <li key={problem}>{problem}</li>
                        ))}
                    </ul>
                </InlineAlert>
            ) : null}

            <p className="text-muted-foreground text-xs">
                {describeReleasePolicy(policy, source)}.
            </p>
        </div>
    )
}

function RuleList({
    rules,
    events,
    hooks,
    environments,
    stateful,
    onChange,
    onUpdate,
    onAdd,
}: {
    rules: readonly DeployRule[]
    events: readonly { value: RuleEvent; label: string; hint: string }[]
    hooks: readonly InboundWebhook[]
    environments: readonly string[]
    stateful: boolean
    onChange: (rules: DeployRule[]) => void
    onUpdate: (id: string, patch: Partial<DeployRule>) => void
    onAdd: () => void
}) {
    return (
        <div className="space-y-3">
            <div className="flex items-end justify-between gap-3">
                <div>
                    <p className="text-sm font-medium">Rules</p>
                    <p className="text-muted-foreground text-sm">
                        The first matching rule decides. Drag-free order: the
                        list runs top to bottom.
                    </p>
                </div>
                <Button
                    size="sm"
                    iconStart={<Plus aria-hidden />}
                    onClick={onAdd}
                >
                    Add a rule
                </Button>
            </div>
            {rules.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No rule yet. Add one to say what should start a deployment.
                </p>
            ) : null}
            {rules.map((rule, index) => (
                <div
                    key={rule.id}
                    className="border-border space-y-3 rounded-lg border p-3"
                >
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                        <Field
                            label={`Rule ${String(index + 1)}`}
                            hint={describeRule(rule)}
                        >
                            <TextInput
                                value={rule.name}
                                onChange={(event) => {
                                    onUpdate(rule.id, {
                                        name: event.target.value,
                                    })
                                }}
                                placeholder="Deploy main"
                                autoComplete="off"
                            />
                        </Field>
                        <div className="flex items-end gap-2 pb-1">
                            <Button
                                size="sm"
                                variant="quiet"
                                aria-label={`Move ${rule.name === '' ? 'rule' : rule.name} up`}
                                disabled={index === 0}
                                onClick={() => {
                                    const next = [...rules]
                                    const before = next[index - 1]
                                    if (before === undefined) return
                                    next[index - 1] = rule
                                    next[index] = before
                                    onChange(next)
                                }}
                            >
                                Up
                            </Button>
                            <Button
                                size="sm"
                                variant="quiet"
                                aria-label={`Move ${rule.name === '' ? 'rule' : rule.name} down`}
                                disabled={index === rules.length - 1}
                                onClick={() => {
                                    const next = [...rules]
                                    const after = next[index + 1]
                                    if (after === undefined) return
                                    next[index + 1] = rule
                                    next[index] = after
                                    onChange(next)
                                }}
                            >
                                Down
                            </Button>
                            <Button
                                size="sm"
                                variant="quiet"
                                iconStart={<Trash2 aria-hidden />}
                                onClick={() => {
                                    onChange(
                                        rules.filter(
                                            (entry) => entry.id !== rule.id
                                        )
                                    )
                                }}
                            >
                                Remove
                            </Button>
                        </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                        <Field label="When">
                            <Select
                                value={rule.event}
                                onValueChange={(next) => {
                                    const event = asEvent(next, rule.event)
                                    onUpdate(rule.id, {
                                        event,
                                        ...(rule.action === 'preview' &&
                                        event !== 'pull_request'
                                            ? { action: 'deploy' as const }
                                            : {}),
                                        ...(event === 'webhook' &&
                                        rule.hookId === null &&
                                        hooks[0] !== undefined
                                            ? { hookId: hooks[0].id }
                                            : {}),
                                    })
                                }}
                                options={events.map((entry) => ({
                                    value: entry.value,
                                    label: entry.label,
                                    description: entry.hint,
                                }))}
                            />
                        </Field>
                        <Field label="Then">
                            <Select
                                value={rule.action}
                                onValueChange={(next) => {
                                    onUpdate(rule.id, {
                                        action: asAction(next, rule.action),
                                    })
                                }}
                                options={RULE_ACTIONS.filter(
                                    (entry) =>
                                        entry.value !== 'preview' ||
                                        rule.event === 'pull_request'
                                ).map((entry) => ({
                                    value: entry.value,
                                    label: entry.label,
                                    description: entry.hint,
                                }))}
                            />
                        </Field>
                        <Field
                            label="Environment"
                            hint="A label the deployment is recorded under."
                            optional
                        >
                            {environments.length > 0 ? (
                                <Select
                                    value={
                                        rule.environment === ''
                                            ? undefined
                                            : rule.environment
                                    }
                                    onValueChange={(next) => {
                                        onUpdate(rule.id, { environment: next })
                                    }}
                                    placeholder="The default environment"
                                    options={environments.map((name) => ({
                                        value: name,
                                        label: name,
                                    }))}
                                />
                            ) : (
                                <TextInput
                                    value={rule.environment}
                                    onChange={(event) => {
                                        onUpdate(rule.id, {
                                            environment: event.target.value,
                                        })
                                    }}
                                    placeholder="production"
                                    mono
                                    autoComplete="off"
                                />
                            )}
                        </Field>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {rule.event === 'push' ? (
                            <Field
                                label="Branch pattern"
                                hint="A glob the branch must match."
                                required
                            >
                                <TextInput
                                    value={rule.branch}
                                    onChange={(event) => {
                                        onUpdate(rule.id, {
                                            branch: event.target.value.trim(),
                                        })
                                    }}
                                    placeholder="main"
                                    mono
                                    autoComplete="off"
                                />
                            </Field>
                        ) : null}
                        {rule.event === 'pull_request' ? (
                            <>
                                <Field
                                    label="Head branch"
                                    hint="The branch the pull request comes from. A glob."
                                    optional
                                >
                                    <TextInput
                                        value={rule.branch}
                                        onChange={(event) => {
                                            onUpdate(rule.id, {
                                                branch: event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="feature/*"
                                        mono
                                        autoComplete="off"
                                    />
                                </Field>
                                <Field
                                    label="Target branch"
                                    hint="The branch the pull request merges into. Empty means any."
                                    optional
                                >
                                    <TextInput
                                        value={rule.baseBranch}
                                        onChange={(event) => {
                                            onUpdate(rule.id, {
                                                baseBranch:
                                                    event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="main"
                                        mono
                                        autoComplete="off"
                                    />
                                </Field>
                            </>
                        ) : null}
                        {rule.event === 'tag' || rule.event === 'release' ? (
                            <Field
                                label="Tag pattern"
                                hint="A glob the tag must match."
                                required
                            >
                                <TextInput
                                    value={rule.tag}
                                    onChange={(event) => {
                                        onUpdate(rule.id, {
                                            tag: event.target.value.trim(),
                                        })
                                    }}
                                    placeholder="v*"
                                    mono
                                    autoComplete="off"
                                />
                            </Field>
                        ) : null}
                        {rule.event === 'webhook' ? (
                            <Field
                                label="Webhook"
                                hint="Which declared webhook this rule listens for."
                                required
                            >
                                {hooks.length === 0 ? (
                                    <p className="text-muted-foreground text-sm">
                                        Declare a webhook in the deployment mode
                                        above first.
                                    </p>
                                ) : (
                                    <Select
                                        value={rule.hookId ?? undefined}
                                        onValueChange={(next) => {
                                            onUpdate(rule.id, { hookId: next })
                                        }}
                                        placeholder="Choose a webhook"
                                        options={hooks.map((hook) => ({
                                            value: hook.id,
                                            label:
                                                hook.name.trim() === ''
                                                    ? 'Unnamed webhook'
                                                    : hook.name,
                                        }))}
                                    />
                                )}
                            </Field>
                        ) : null}
                        <Field
                            label="Deploy strategy"
                            hint={
                                DEPLOY_STRATEGIES.find(
                                    (entry) => entry.value === rule.strategy
                                )?.hint
                            }
                        >
                            <Select
                                value={rule.strategy}
                                onValueChange={(next) => {
                                    const strategy = DEPLOY_STRATEGIES.some(
                                        (entry) => entry.value === next
                                    )
                                        ? (next as DeployRule['strategy'])
                                        : rule.strategy
                                    onUpdate(rule.id, { strategy })
                                }}
                                options={DEPLOY_STRATEGIES.filter(
                                    (entry) =>
                                        !stateful ||
                                        (entry.value !== 'blue-green' &&
                                            entry.value !== 'canary')
                                ).map((entry) => ({
                                    value: entry.value,
                                    label: entry.label,
                                    description: entry.hint,
                                }))}
                            />
                        </Field>
                    </div>
                    {rule.event === 'pull_request' ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field
                                label="Labels"
                                hint="One label per line. The pull request must carry all of them."
                                optional
                            >
                                <Textarea
                                    value={rule.labels.join('\n')}
                                    onChange={(event) => {
                                        onUpdate(rule.id, {
                                            labels: lines(event.target.value),
                                        })
                                    }}
                                    rows={2}
                                    placeholder={'deploy\nproduction'}
                                    className="font-mono"
                                />
                            </Field>
                            <div className="flex items-end pb-1">
                                <Checkbox
                                    checked={rule.includeDrafts}
                                    onCheckedChange={(checked) => {
                                        onUpdate(rule.id, {
                                            includeDrafts: checked,
                                        })
                                    }}
                                    label="Include draft pull requests"
                                    description="Off waits until the pull request is ready for review."
                                />
                            </div>
                        </div>
                    ) : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field
                            label="Only when these paths change"
                            hint="One glob per line. Empty matches every change."
                            optional
                        >
                            <Textarea
                                value={rule.paths.join('\n')}
                                onChange={(event) => {
                                    onUpdate(rule.id, {
                                        paths: lines(event.target.value),
                                    })
                                }}
                                rows={2}
                                placeholder={'apps/api/**\npackages/shared/**'}
                                className="font-mono"
                            />
                        </Field>
                        <Field
                            label="Never when these paths change"
                            hint="One glob per line. Excludes win over includes."
                            optional
                        >
                            <Textarea
                                value={rule.excludePaths.join('\n')}
                                onChange={(event) => {
                                    onUpdate(rule.id, {
                                        excludePaths: lines(event.target.value),
                                    })
                                }}
                                rows={2}
                                placeholder={'docs/**\n**/*.md'}
                                className="font-mono"
                            />
                        </Field>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                        <Checkbox
                            checked={rule.requireAllPaths}
                            onCheckedChange={(checked) => {
                                onUpdate(rule.id, { requireAllPaths: checked })
                            }}
                            label="Every path must change"
                            description="Off matches when any one of the paths changed."
                        />
                        <Checkbox
                            checked={rule.bypassCache}
                            onCheckedChange={(checked) => {
                                onUpdate(rule.id, { bypassCache: checked })
                            }}
                            label="Rebuild without the layer cache"
                            description="Slower, but every layer is built again."
                        />
                        <Checkbox
                            checked={rule.requireApproval}
                            onCheckedChange={(checked) => {
                                onUpdate(rule.id, { requireApproval: checked })
                            }}
                            label="Require an approval"
                            description="This rule's deployments wait for a person."
                        />
                        <Checkbox
                            checked={rule.enabled}
                            onCheckedChange={(checked) => {
                                onUpdate(rule.id, { enabled: checked })
                            }}
                            label="Rule is active"
                            description="Off keeps the rule but never matches it."
                        />
                    </div>
                    <Field
                        label="Rule script"
                        hint="Runs in the built image before this rule's deploy. Empty skips it."
                        optional
                    >
                        <Textarea
                            value={rule.script}
                            onChange={(event) => {
                                onUpdate(rule.id, {
                                    script: event.target.value,
                                })
                            }}
                            rows={2}
                            placeholder="npm run db:migrate"
                            className="font-mono"
                        />
                    </Field>
                    {rule.action !== 'skip' ? null : (
                        <p className="text-muted-foreground text-xs">
                            A skip rule stops the list: no later rule can start
                            a deployment for the same event.
                        </p>
                    )}
                </div>
            ))}
        </div>
    )
}

function WebhookList({
    hooks,
    events,
    onChange,
    onUpdate,
    onAdd,
}: {
    hooks: readonly InboundWebhook[]
    events: readonly { value: RuleEvent; label: string; hint: string }[]
    onChange: (hooks: InboundWebhook[]) => void
    onUpdate: (id: string, patch: Partial<InboundWebhook>) => void
    onAdd: () => void
}) {
    const choices = events.filter(
        (entry) => entry.value !== 'manual' && entry.value !== 'schedule'
    )
    return (
        <div className="space-y-3">
            <div className="flex items-end justify-between gap-3">
                <div>
                    <p className="text-sm font-medium">Webhooks</p>
                    <p className="text-muted-foreground text-sm">
                        Each caller has its own secret. The platform rejects a
                        payload whose signature does not match.
                    </p>
                </div>
                <Button
                    size="sm"
                    iconStart={<Plus aria-hidden />}
                    onClick={onAdd}
                >
                    Add a webhook
                </Button>
            </div>
            {hooks.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No webhook yet. Add one and give the caller its secret.
                </p>
            ) : null}
            {hooks.map((hook, index) => (
                <div
                    key={hook.id}
                    className="border-border space-y-3 rounded-lg border p-3"
                >
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                        <Field label={`Webhook ${String(index + 1)}`}>
                            <TextInput
                                value={hook.name}
                                onChange={(event) => {
                                    onUpdate(hook.id, {
                                        name: event.target.value.trim(),
                                    })
                                }}
                                placeholder="ci"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <Field
                            label="Secret"
                            hint="Sent by the caller; stored encrypted."
                            required
                        >
                            <TextInput
                                value={hook.secret}
                                onChange={(event) => {
                                    onUpdate(hook.id, {
                                        secret: event.target.value,
                                    })
                                }}
                                placeholder="a long random string"
                                type="password"
                                mono
                                autoComplete="new-password"
                            />
                        </Field>
                        <div className="flex items-end pb-1">
                            <Button
                                size="sm"
                                variant="quiet"
                                iconStart={<Trash2 aria-hidden />}
                                onClick={() => {
                                    onChange(
                                        hooks.filter(
                                            (entry) => entry.id !== hook.id
                                        )
                                    )
                                }}
                            >
                                Remove
                            </Button>
                        </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field
                            label="Ref pattern"
                            hint="A glob the payload's ref must match, such as refs/heads/main. Empty accepts any."
                            optional
                        >
                            <TextInput
                                value={hook.ref}
                                onChange={(event) => {
                                    onUpdate(hook.id, {
                                        ref: event.target.value.trim(),
                                    })
                                }}
                                placeholder="refs/heads/main"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <div className="flex items-end pb-1">
                            <Checkbox
                                checked={hook.enabled}
                                onCheckedChange={(checked) => {
                                    onUpdate(hook.id, { enabled: checked })
                                }}
                                label="Webhook is active"
                                description="Off keeps the secret but rejects calls."
                            />
                        </div>
                    </div>
                    <Field
                        label="Events"
                        hint="Only these payload events start a deployment. None means every event."
                        group
                    >
                        <div className="grid gap-1 sm:grid-cols-2">
                            {choices.map((entry) => (
                                <Checkbox
                                    key={entry.value}
                                    checked={hook.events.includes(entry.value)}
                                    onCheckedChange={(checked) => {
                                        const next = checked
                                            ? [...hook.events, entry.value]
                                            : hook.events.filter(
                                                  (value) =>
                                                      value !== entry.value
                                              )
                                        onUpdate(hook.id, { events: next })
                                    }}
                                    label={entry.label}
                                />
                            ))}
                        </div>
                    </Field>
                </div>
            ))}
        </div>
    )
}

const DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** Release windows: recurring freezes or change windows that block or queue a release. */
function WindowList({
    windows,
    onChange,
    onUpdate,
    onAdd,
}: {
    windows: readonly FreezeWindow[]
    onChange: (windows: FreezeWindow[]) => void
    onUpdate: (id: string, patch: Partial<FreezeWindow>) => void
    onAdd: () => void
}) {
    return (
        <div className="space-y-3">
            <div className="flex items-end justify-between gap-3">
                <div>
                    <p className="text-sm font-medium">Deployment windows</p>
                    <p className="text-muted-foreground text-sm">
                        A window blocks or queues a deployment inside it. An
                        empty day list means every day. Off keeps a window but
                        never applies it.
                    </p>
                </div>
                <Button
                    size="sm"
                    iconStart={<Plus aria-hidden />}
                    onClick={onAdd}
                >
                    Add a window
                </Button>
            </div>
            {windows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No window: a deployment can go out at any time.
                </p>
            ) : null}
            {windows.map((window) => (
                <div
                    key={window.id}
                    className="border-border space-y-3 rounded-lg border p-3"
                >
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                        <Field label="Window">
                            <TextInput
                                value={window.name}
                                onChange={(event) => {
                                    onUpdate(window.id, {
                                        name: event.target.value,
                                    })
                                }}
                                placeholder="Year-end freeze"
                                autoComplete="off"
                            />
                        </Field>
                        <div className="flex items-end gap-4 pb-1">
                            <Checkbox
                                checked={window.enabled}
                                onCheckedChange={(checked) => {
                                    onUpdate(window.id, { enabled: checked })
                                }}
                                label="Enabled"
                                description="Off keeps it but never applies it."
                            />
                            <Button
                                size="sm"
                                variant="quiet"
                                iconStart={<Trash2 aria-hidden />}
                                onClick={() => {
                                    onChange(
                                        windows.filter(
                                            (entry) => entry.id !== window.id
                                        )
                                    )
                                }}
                            >
                                Remove
                            </Button>
                        </div>
                    </div>
                    <Field label="Days" hint="Empty means every day." group>
                        <div className="flex flex-wrap gap-2">
                            {DAY_LABEL.map((label, day) => (
                                <Checkbox
                                    key={label}
                                    checked={window.days.includes(day)}
                                    onCheckedChange={(checked) => {
                                        onUpdate(window.id, {
                                            days: checked
                                                ? [...window.days, day].sort(
                                                      (a, b) => a - b
                                                  )
                                                : window.days.filter(
                                                      (entry) => entry !== day
                                                  ),
                                        })
                                    }}
                                    label={label}
                                />
                            ))}
                        </div>
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-4">
                        <Field label="From" hint="HH:MM">
                            <TextInput
                                value={window.from}
                                onChange={(event) => {
                                    onUpdate(window.id, {
                                        from: event.target.value.trim(),
                                    })
                                }}
                                placeholder="17:00"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="To" hint="HH:MM">
                            <TextInput
                                value={window.to}
                                onChange={(event) => {
                                    onUpdate(window.id, {
                                        to: event.target.value.trim(),
                                    })
                                }}
                                placeholder="09:00"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Time zone">
                            <Select
                                value={window.timezone}
                                onValueChange={(next) => {
                                    onUpdate(window.id, { timezone: next })
                                }}
                                options={TIMEZONES.map((entry) => ({
                                    value: entry.value,
                                    label: entry.label,
                                }))}
                            />
                        </Field>
                        <Field label="Inside the window">
                            <Select
                                value={window.action}
                                onValueChange={(next) => {
                                    onUpdate(window.id, {
                                        action:
                                            next === 'queue'
                                                ? 'queue'
                                                : 'block',
                                    })
                                }}
                                options={[
                                    {
                                        value: 'block',
                                        label: 'Block the deployment',
                                    },
                                    {
                                        value: 'queue',
                                        label: 'Queue it until after',
                                    },
                                ]}
                            />
                        </Field>
                    </div>
                </div>
            ))}
        </div>
    )
}
