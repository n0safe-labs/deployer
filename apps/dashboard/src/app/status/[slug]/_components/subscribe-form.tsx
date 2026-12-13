'use client'

import { useState } from 'react'

import {
    Button,
    errorMessage,
    Field,
    InlineAlert,
    Panel,
    SegmentedControl,
    TextInput,
} from '@deployer/ui/dashboard'

import { useSubscribeStatusPage } from '@/domains/status-page/hooks'
import type { StatusSubscriptionChannel } from '@/domains/status-page/model'

/**
 * Subscribe to a published status page.
 *
 * The address is sent to the public subscribe procedure and forgotten: no
 * token is returned to this component, stored, or shown. The visitor confirms
 * from the link the platform sends to a subscribed email (or webhook ping), so
 * the success state only says what happens next.
 */
export function SubscribeForm({ slug }: { slug: string }) {
    const [channel, setChannel] = useState<StatusSubscriptionChannel>('email')
    const [address, setAddress] = useState('')
    const [submitted, setSubmitted] = useState(false)
    const mutation = useSubscribeStatusPage()

    const trimmed = address.trim()
    const canSubmit = trimmed !== '' && !mutation.isPending

    return (
        <Panel
            title="Get status updates"
            description="Subscribe to be told when this page's overall status changes or an incident is posted. Nothing else is sent."
        >
            {submitted ? (
                <InlineAlert tone="info" title="Check your confirmation">
                    {channel === 'email'
                        ? 'We sent a confirmation link to that address. Open it to finish subscribing; until then no updates are sent.'
                        : 'We sent a confirmation ping to that endpoint. Confirm from the link it received to finish subscribing; until then no updates are sent.'}
                </InlineAlert>
            ) : (
                <form
                    className="flex flex-col gap-4"
                    onSubmit={(event) => {
                        event.preventDefault()
                        if (!canSubmit) return
                        mutation.mutate(
                            { slug, channel, address: trimmed },
                            {
                                onSuccess: () => {
                                    setSubmitted(true)
                                },
                            }
                        )
                    }}
                >
                    <Field label="Subscribe by">
                        <SegmentedControl
                            aria-label="Subscribe by"
                            value={channel}
                            onValueChange={(value) => {
                                setChannel(value as StatusSubscriptionChannel)
                            }}
                            options={[
                                { value: 'email', label: 'Email' },
                                { value: 'webhook', label: 'Webhook' },
                            ]}
                        />
                    </Field>
                    <Field
                        label={
                            channel === 'email'
                                ? 'Email address'
                                : 'Webhook URL'
                        }
                        hint={
                            channel === 'email'
                                ? 'The address updates are sent to.'
                                : 'An https endpoint that receives a confirmation ping first.'
                        }
                        required
                    >
                        <TextInput
                            value={address}
                            mono={channel === 'webhook'}
                            type={channel === 'email' ? 'email' : 'url'}
                            inputMode={channel === 'email' ? 'email' : 'url'}
                            autoComplete={channel === 'email' ? 'email' : 'off'}
                            placeholder={
                                channel === 'email'
                                    ? 'you@example.com'
                                    : 'https://hooks.example.com/status'
                            }
                            onChange={(event) => {
                                setAddress(event.target.value)
                            }}
                        />
                    </Field>
                    {mutation.isError ? (
                        <InlineAlert tone="danger" title="Could not subscribe">
                            {errorMessage(mutation.error)}
                        </InlineAlert>
                    ) : null}
                    <div>
                        <Button
                            type="submit"
                            variant="primary"
                            loading={mutation.isPending}
                            disabled={!canSubmit}
                        >
                            Subscribe
                        </Button>
                    </div>
                </form>
            )}
        </Panel>
    )
}
