'use client'

import { Mail, RefreshCw, Send } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    KeyValueList,
    Missing,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Switch,
    TextInput,
    Textarea,
    Time,
} from '@deployer/ui/dashboard'

import {
    useEmailSettings,
    useTestEmail,
    useUpdateEmailSettings,
} from '@/domains/email/hooks'
import { isNotFound } from '@/lib/errors/http-errors'
import { Settings } from '@/routes'

/**
 * Email delivery settings.
 *
 * SMTP credentials are environment variables; this page only edits the
 * non-secret recipient list and the channel's enabled flag, then proves the
 * transport with a real test send.
 */
export default function EmailSettingsPage() {
    const query = useEmailSettings()
    const update = useUpdateEmailSettings()
    const test = useTestEmail()
    const [recipients, setRecipients] = useState('')
    const [enabled, setEnabled] = useState(false)
    const [to, setTo] = useState('')
    const data = query.data

    useEffect(() => {
        if (data === undefined) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the form adopts the server read once it arrives
        setRecipients(data.recipients.join('\n'))
        setEnabled(data.enabled)
    }, [data])

    const save = () => {
        update.mutate({
            recipients: recipients
                .split(/[\n,]/)
                .map((entry) => entry.trim())
                .filter((entry) => entry !== ''),
            enabled,
        })
    }

    return (
        <PageFrame>
            <PageHeader
                title="Email"
                description="The platform's SMTP transport and the addresses that receive alerts."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={() => void query.refetch()}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            {data?.misconfigured === true ? (
                <InlineAlert tone="danger" title="SMTP is misconfigured">
                    {data.reason ??
                        'Check the SMTP_* environment variables on the API service.'}
                </InlineAlert>
            ) : data?.configured === false ? (
                <InlineAlert tone="warn" title="SMTP is not configured">
                    {data.reason ??
                        'Set SMTP_HOST, SMTP_PORT and SMTP_FROM on the API service before enabling email alerts.'}
                </InlineAlert>
            ) : null}

            {query.isError && data === undefined ? (
                isNotFound(query.error) ? (
                    <Missing
                        what="email settings record"
                        hint="The API answered that this platform has no email settings to read."
                        action={{
                            label: 'Back to settings',
                            href: Settings(),
                        }}
                    />
                ) : (
                    <ReadError
                        what="the email settings"
                        onRetry={() => void query.refetch()}
                    />
                )
            ) : query.isPending && data === undefined ? (
                <SkeletonRows rows={4} />
            ) : data === undefined ? null : (
                <div className="grid gap-4 lg:grid-cols-2">
                    <Panel
                        title="Transport"
                        description="Read-only. Credentials never leave the API environment."
                        meta={
                            <StatusMark
                                tone={data.configured ? 'live' : 'fault'}
                                word={
                                    data.configured ? 'Configured' : 'Missing'
                                }
                            />
                        }
                        padded
                    >
                        <KeyValueList
                            items={[
                                {
                                    label: 'Host',
                                    value: data.transport?.host ?? '—',
                                    mono: true,
                                },
                                {
                                    label: 'Port',
                                    value:
                                        data.transport === null
                                            ? '—'
                                            : String(data.transport.port),
                                },
                                {
                                    label: 'Security',
                                    value:
                                        data.transport === null
                                            ? '—'
                                            : data.transport.secure
                                              ? 'Implicit TLS'
                                              : data.transport.starttls
                                                ? 'STARTTLS'
                                                : 'Plaintext (explicitly allowed)',
                                },
                                {
                                    label: 'From',
                                    value: data.from ?? '—',
                                    mono: true,
                                },
                            ]}
                        />
                    </Panel>

                    <Panel
                        title="Delivery"
                        description="Who receives alert emails, and the newest attempt."
                        padded
                    >
                        <div className="space-y-4">
                            <Field
                                label="Recipients"
                                hint="One address per line, or comma separated. These addresses are not secret."
                            >
                                <Textarea
                                    rows={5}
                                    value={recipients}
                                    onChange={(event) => {
                                        setRecipients(event.target.value)
                                    }}
                                    placeholder="ops@example.com"
                                />
                            </Field>
                            <Field
                                label="Email alerts"
                                hint="When off, the channel stays configured but the dispatcher skips it."
                            >
                                <Switch
                                    checked={enabled}
                                    onCheckedChange={setEnabled}
                                    label="Email alerts"
                                />
                            </Field>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    variant="primary"
                                    loading={update.isPending}
                                    onClick={save}
                                >
                                    <Mail aria-hidden />
                                    Save recipients
                                </Button>
                                {update.error ? (
                                    <span className="text-sm text-red-600">
                                        {update.error instanceof Error
                                            ? update.error.message
                                            : 'Could not save.'}
                                    </span>
                                ) : null}
                            </div>
                            <Field
                                label="Send a test"
                                hint="Leave blank to send to every saved recipient."
                            >
                                <div className="flex gap-2">
                                    <TextInput
                                        value={to}
                                        onChange={(event) => {
                                            setTo(event.target.value)
                                        }}
                                        placeholder="you@example.com"
                                        inputMode="email"
                                    />
                                    <Button
                                        variant="secondary"
                                        loading={test.isPending}
                                        onClick={() => {
                                            test.mutate(
                                                to.trim() === ''
                                                    ? {}
                                                    : { to: to.trim() }
                                            )
                                        }}
                                    >
                                        <Send aria-hidden />
                                        Send
                                    </Button>
                                </div>
                            </Field>
                            {test.data ? (
                                <InlineAlert
                                    tone={
                                        test.data.delivered ? 'info' : 'danger'
                                    }
                                    title={
                                        test.data.delivered
                                            ? 'Test delivered'
                                            : 'Test failed'
                                    }
                                >
                                    {test.data.message}
                                </InlineAlert>
                            ) : null}
                            {test.error ? (
                                <InlineAlert tone="danger" title="Test failed">
                                    {test.error instanceof Error
                                        ? test.error.message
                                        : 'The API did not answer.'}
                                </InlineAlert>
                            ) : null}
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Last delivery',
                                        value:
                                            data.lastDelivery === null ? (
                                                'None yet'
                                            ) : (
                                                <span className="flex flex-wrap items-center gap-2">
                                                    <StatusMark
                                                        tone={
                                                            data.lastDelivery
                                                                .status ===
                                                            'delivered'
                                                                ? 'live'
                                                                : 'fault'
                                                        }
                                                        word={
                                                            data.lastDelivery
                                                                .status
                                                        }
                                                    />
                                                    <Time
                                                        value={
                                                            data.lastDelivery.at
                                                        }
                                                    />
                                                </span>
                                            ),
                                    },
                                    {
                                        label: 'Last error',
                                        value: data.lastDelivery?.error ?? '—',
                                    },
                                ]}
                            />
                        </div>
                    </Panel>
                </div>
            )}
        </PageFrame>
    )
}
