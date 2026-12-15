'use client'

import type {
    NetworkCertificateReachabilityCheck,
    NetworkDnsProvider,
} from '@deployer/bff-contracts'
import {
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    Switch,
    TextInput,
    Time,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import {
    useCheckCertificateReachability,
    useIssueCertificate,
} from '@/domains/certificates/hooks'
import {
    activeDnsProviders,
    CHECK_KEY_LABEL,
    CHECK_STATUS,
    checklistSummary,
    emptyIssueForm,
    emptyReachabilityForm,
    issueFormErrors,
    issuePayload,
    issueResultModel,
    NO_DNS_PROVIDER,
    reachabilityFormErrors,
    reachabilityPayload,
} from '@/domains/certificates/models/management'
import { useNetworkDnsProviders } from '@/domains/network/hooks'

function dnsOptions(providers: readonly NetworkDnsProvider[]) {
    return [
        {
            value: NO_DNS_PROVIDER,
            label: copy.settings.values.dnsProviderNone,
        },
        ...activeDnsProviders(providers).map((provider) => ({
            value: provider.id,
            label: provider.name,
            description: provider.providerType,
        })),
    ]
}

function ReachabilityChecklist({
    checklist,
}: {
    checklist: NetworkCertificateReachabilityCheck
}) {
    const summary = checklistSummary(checklist)
    return (
        <div className="bg-card border-border space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{copy.checklist.title}</span>
                    {summary === null ? null : (
                        <StatusMark tone={summary.tone} word={summary.word} />
                    )}
                </div>
                <span className="text-muted-foreground flex items-center gap-1 text-xs">
                    <span>{copy.checklist.checkedAt}</span>
                    <Time value={checklist.checkedAt} />
                </span>
            </div>
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-mono">{checklist.host}</span>
                <span>
                    {checklist.wildcard
                        ? copy.checklist.wildcardYes
                        : copy.checklist.wildcardNo}
                </span>
                {summary === null ? null : <span>{summary.detail}</span>}
            </div>
            <ul className="divide-border divide-y">
                {checklist.checks.map((check) => {
                    const status = CHECK_STATUS[check.status]
                    return (
                        <li
                            key={check.key}
                            className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0"
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium">
                                    {CHECK_KEY_LABEL[check.key]}
                                </span>
                                <StatusMark
                                    tone={status.tone}
                                    word={status.word}
                                />
                            </div>
                            <p className="text-muted-foreground text-sm">
                                {check.detail}
                            </p>
                            {check.dependency === null ? null : (
                                <p className="text-muted-foreground text-xs">
                                    {copy.checklist.dependency(
                                        check.dependency
                                    )}
                                </p>
                            )}
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}

function ReachabilityCheckForm({
    providers,
}: {
    providers: readonly NetworkDnsProvider[]
}) {
    const check = useCheckCertificateReachability()
    const form = useFormState({
        initial: emptyReachabilityForm(),
        validate: reachabilityFormErrors,
    })
    const options = dnsOptions(providers)

    return (
        <section className="space-y-3">
            <div>
                <h3 className="font-display text-xl font-semibold">
                    {copy.issuance.checkTitle}
                </h3>
                <p className="text-muted-foreground text-sm">
                    {copy.issuance.checkDescription}
                </p>
            </div>
            <form
                noValidate
                className="space-y-4"
                onSubmit={form.submit((values) => {
                    check.mutate(reachabilityPayload(values))
                })}
            >
                <Field
                    label={copy.issuance.fields.domain.label}
                    hint={copy.issuance.fields.domain.hint}
                    error={form.error('domain')}
                    required
                >
                    <TextInput
                        {...form.bind('domain')}
                        mono
                        placeholder={copy.issuance.placeholders.domain}
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                    />
                </Field>
                <Field
                    label={copy.issuance.fields.dnsProvider.label}
                    hint={copy.issuance.fields.dnsProvider.hint}
                >
                    <Select
                        value={form.values.dnsProviderId}
                        onValueChange={(value) => {
                            form.set('dnsProviderId', value)
                        }}
                        options={options}
                        placeholder={copy.common.selectPlaceholder}
                    />
                </Field>
                <Button
                    type="submit"
                    variant="secondary"
                    loading={check.isPending}
                >
                    {check.isPending
                        ? copy.issuance.checking
                        : copy.issuance.checkButton}
                </Button>
            </form>
            {check.error ? (
                <InlineAlert
                    tone="danger"
                    title={copy.issuance.checkFailedTitle}
                >
                    {errorMessage(check.error)}
                </InlineAlert>
            ) : null}
            {check.data === undefined ? null : (
                <ReachabilityChecklist checklist={check.data} />
            )}
        </section>
    )
}

function IssueCertificateForm({
    providers,
}: {
    providers: readonly NetworkDnsProvider[]
}) {
    const issue = useIssueCertificate()
    const form = useFormState({
        initial: emptyIssueForm(),
        validate: issueFormErrors,
    })
    const options = dnsOptions(providers)
    const result =
        issue.data === undefined ? null : issueResultModel(issue.data)

    return (
        <section className="space-y-3">
            <div>
                <h3 className="font-display text-xl font-semibold">
                    {copy.issuance.issueTitle}
                </h3>
                <p className="text-muted-foreground text-sm">
                    {copy.issuance.issueDescription}
                </p>
            </div>
            <form
                noValidate
                className="space-y-4"
                onSubmit={form.submit((values) => {
                    issue.mutate(issuePayload(values))
                })}
            >
                <Field
                    label={copy.issuance.fields.domain.label}
                    hint={copy.issuance.fields.domain.hint}
                    error={form.error('domain')}
                    required
                >
                    <TextInput
                        {...form.bind('domain')}
                        mono
                        placeholder={copy.issuance.placeholders.domain}
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                    />
                </Field>
                <Switch
                    checked={form.values.wildcard}
                    onCheckedChange={(checked) => {
                        form.set('wildcard', checked)
                    }}
                    label={copy.issuance.fields.wildcard.label}
                    description={copy.issuance.fields.wildcard.description}
                />
                <Field
                    label={copy.issuance.fields.dnsProvider.label}
                    hint={copy.issuance.fields.dnsProvider.hint}
                >
                    <Select
                        value={form.values.dnsProviderId}
                        onValueChange={(value) => {
                            form.set('dnsProviderId', value)
                        }}
                        options={options}
                        placeholder={copy.common.selectPlaceholder}
                    />
                </Field>
                <Button type="submit" variant="primary" loading={issue.pending}>
                    {issue.pending
                        ? copy.issuance.issuing
                        : copy.issuance.issueButton}
                </Button>
            </form>
            {issue.error ? (
                <InlineAlert
                    tone="danger"
                    title={copy.issuance.issueFailedTitle}
                >
                    {errorMessage(issue.error)}
                </InlineAlert>
            ) : null}
            {result === null ? null : (
                <InlineAlert
                    tone={result.issued ? 'info' : 'danger'}
                    title={result.word}
                >
                    {result.detail}
                </InlineAlert>
            )}
        </section>
    )
}

export function IssuanceSection() {
    const providers = useNetworkDnsProviders()
    const list = providers.data?.providers ?? []
    return (
        <Panel
            title={copy.issuance.title}
            description={copy.issuance.description}
            padded
        >
            <div className="grid gap-6 lg:grid-cols-2">
                <ReachabilityCheckForm providers={list} />
                <IssueCertificateForm providers={list} />
            </div>
        </Panel>
    )
}
