'use client'

import { useState } from 'react'

import type {
    SecretsProviderKind,
    SecretsProviderView,
} from '@deployer/bff-contracts/modules/secrets-providers'
import {
    Button,
    CopyButton,
    Field,
    InlineAlert,
    Select,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useSecretsProviderKeys,
    useSecretsProviders,
} from '@/domains/secrets-providers/hooks'
import {
    providerPathProblem,
    providerReference,
} from '@/domains/secrets-providers/model'

function mountOf(view: SecretsProviderView | undefined): string {
    return view?.type === 'vault' ? view.mount : 'secret'
}

/**
 * The reference picker the Variables/Build editor opens.
 *
 * It lists provider key NAMES through the API, never values, and hands the
 * caller the exact string to store as a variable value. Wiring the Variables
 * screen is a one-line import + `onSelect` callback; the component deliberately
 * owns no form state beyond the provider/path it is browsing.
 */
export function ServiceSecretReferencePicker({
    onSelect,
    initialProvider = 'vault',
}: {
    onSelect: (reference: string) => void
    initialProvider?: SecretsProviderKind
}) {
    const providers = useSecretsProviders()
    const configured = (providers.data?.providers ?? []).filter(
        (view) => view.configured && view.enabled
    )
    const [kind, setKind] = useState<SecretsProviderKind>(
        configured.some((view) => view.type === initialProvider)
            ? initialProvider
            : (configured[0]?.type ?? initialProvider)
    )
    const [path, setPath] = useState(kind === 'vault' ? '' : '/')
    const preview = useSecretsProviderKeys()
    const view = configured.find((entry) => entry.type === kind)
    const problem = providerPathProblem(path)

    if (providers.isPending) {
        return (
            <p className="text-muted-foreground text-sm">Reading providers…</p>
        )
    }
    if (configured.length === 0) {
        return (
            <InlineAlert tone="warn" title="No enabled secrets provider">
                Configure Vault or Infisical in Settings → Secrets → Providers
                before inserting an external reference.
            </InlineAlert>
        )
    }

    return (
        <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Provider">
                    <Select
                        value={kind}
                        onValueChange={(value) => {
                            const next: SecretsProviderKind =
                                value === 'infisical' ? 'infisical' : 'vault'
                            setKind(next)
                            setPath(next === 'vault' ? '' : '/')
                        }}
                        options={configured.map((entry) => ({
                            value: entry.type,
                            label:
                                entry.type === 'vault'
                                    ? 'HashiCorp Vault'
                                    : 'Infisical',
                        }))}
                    />
                </Field>
                <Field
                    label="Path"
                    hint={
                        kind === 'vault'
                            ? 'The KV path, for example prod/database.'
                            : 'The secret path, for example /prod/database.'
                    }
                    error={
                        path.trim() === '' ? undefined : (problem ?? undefined)
                    }
                >
                    <TextInput
                        value={path}
                        onChange={(event) => {
                            setPath(event.target.value)
                        }}
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>
            <Button
                size="sm"
                variant="secondary"
                loading={preview.pending}
                disabled={problem !== null}
                onClick={() => {
                    preview.mutate({ provider: kind, body: { path } })
                }}
            >
                List key names
            </Button>
            {preview.error ? (
                <InlineAlert tone="danger" title="Couldn’t list keys">
                    {preview.error.message}
                </InlineAlert>
            ) : null}
            {preview.data === undefined ? null : preview.data.keys.length ===
              0 ? (
                <p className="text-muted-foreground text-sm">
                    No keys at that path.
                </p>
            ) : (
                <ul className="divide-y rounded-lg border">
                    {preview.data.keys.map((key) => {
                        const reference = providerReference(kind, {
                            mount: mountOf(view),
                            path,
                            key,
                        })
                        return (
                            <li
                                key={key}
                                className="flex items-center justify-between gap-3 px-3 py-2"
                            >
                                <button
                                    type="button"
                                    className="text-left font-mono text-xs hover:underline"
                                    onClick={() => {
                                        onSelect(reference)
                                    }}
                                >
                                    {reference}
                                </button>
                                <CopyButton
                                    value={reference}
                                    label="reference"
                                />
                            </li>
                        )
                    })}
                </ul>
            )}
        </div>
    )
}
