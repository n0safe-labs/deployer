'use client'

import { Link2, Upload } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    CopyButton,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    Select,
    TextInput,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import { usePresignGet, usePresignPut } from '../hooks'

const EXPIRY_OPTIONS = [
    { value: '300', label: '5 minutes' },
    { value: '900', label: '15 minutes' },
    { value: '3600', label: '1 hour' },
    { value: '86400', label: '24 hours' },
]

/**
 * Presigned access for one object key.
 *
 * The URL is a bearer capability: anyone who holds it can use it until it
 * expires. It is shown once here and never stored, cached or logged. The URL is
 * signed against the platform's configured object-storage endpoint, so a
 * browser must be able to reach that endpoint.
 */
export function BucketPresignPanel({ bucketId }: { bucketId: string }) {
    const get = usePresignGet(bucketId)
    const put = usePresignPut(bucketId)
    const [key, setKey] = useState('')
    const [expiry, setExpiry] = useState('900')
    const [contentType, setContentType] = useState('')
    const [localError, setLocalError] = useState<string | null>(null)

    const result = get.data ?? put.data

    function sign(kind: 'get' | 'put'): void {
        const clean = key.trim().replace(/^\/+/, '')
        if (clean === '') {
            setLocalError('Enter the object key to sign.')
            return
        }
        if (clean.includes('..')) {
            setLocalError('The key may not contain a ".." segment.')
            return
        }
        setLocalError(null)
        const expiresSeconds = Number.parseInt(expiry, 10)
        if (kind === 'get') {
            get.mutate({ key: clean, expiresSeconds })
        } else {
            const type = contentType.trim()
            put.mutate({
                key: clean,
                expiresSeconds,
                ...(type === '' ? {} : { contentType: type }),
            })
        }
    }

    const failure = get.error ?? put.error

    return (
        <Panel
            title="Presigned URLs"
            description="Sign one GET or PUT URL for an object key. The runtime signs it with the bucket credential; the URL is never stored by this screen."
            padded
        >
            <div className="space-y-5">
                <InlineAlert
                    tone="warn"
                    title="A presigned URL is a capability"
                >
                    Anyone who holds the URL can use it until it expires. Treat
                    it like a password and do not paste it into a shared
                    channel.
                </InlineAlert>

                <Field
                    label="Object key"
                    hint="Relative to the bucket prefix. No leading slash and no “..” segment."
                    error={localError ?? undefined}
                >
                    <TextInput
                        value={key}
                        placeholder="uploads/report.pdf"
                        onChange={(event) => {
                            setKey(event.target.value)
                            setLocalError(null)
                        }}
                    />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Expires">
                        <Select
                            value={expiry}
                            onValueChange={setExpiry}
                            options={EXPIRY_OPTIONS}
                        />
                    </Field>
                    <Field
                        label="Content type (upload)"
                        hint="Optional; it is sent by the uploader, not signed."
                    >
                        <TextInput
                            value={contentType}
                            placeholder="application/pdf"
                            onChange={(event) => {
                                setContentType(event.target.value)
                            }}
                        />
                    </Field>
                </div>

                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="secondary"
                        loading={get.pending}
                        onClick={() => {
                            sign('get')
                        }}
                    >
                        <Link2 aria-hidden />
                        Sign download
                    </Button>
                    <Button
                        variant="primary"
                        loading={put.pending}
                        onClick={() => {
                            sign('put')
                        }}
                    >
                        <Upload aria-hidden />
                        Sign upload
                    </Button>
                </div>

                {failure !== null && failure !== undefined ? (
                    <InlineAlert tone="danger" title="Could not sign the URL">
                        {errorMessage(failure)}
                    </InlineAlert>
                ) : null}

                {result !== undefined ? (
                    <div className="space-y-4">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Method',
                                    value: result.method,
                                },
                                {
                                    label: 'Expires',
                                    value: <Time value={result.expiresAt} />,
                                },
                                ...Object.entries(result.headers).map(
                                    ([name, headerValue]) => ({
                                        label: name,
                                        value: headerValue,
                                    })
                                ),
                            ]}
                        />
                        <Field
                            label="Signed URL"
                            hint="Copy it now; the screen keeps it only until you navigate away."
                        >
                            <div className="flex gap-2">
                                <TextInput
                                    readOnly
                                    value={result.url}
                                    className="font-mono text-xs"
                                    onFocus={(event) => {
                                        event.currentTarget.select()
                                    }}
                                />
                                <CopyButton
                                    value={result.url}
                                    label="signed URL"
                                />
                            </div>
                        </Field>
                    </div>
                ) : null}
            </div>
        </Panel>
    )
}
