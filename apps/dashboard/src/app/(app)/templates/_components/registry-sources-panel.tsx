'use client'

import { useState } from 'react'

import {
    Badge,
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    Stack,
    StatusMark,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import {
    useCreateRegistrySource,
    useDeleteRegistrySource,
    useImportRegistryManifest,
    usePublishRegistryManifest,
    useRegistryEvents,
    useRegistrySources,
    useSyncRegistrySource,
    useVerifyRegistrySignature,
} from '@/domains/templates/hooks'
import { registryEventStateWord } from '@/domains/templates/model'

const MANIFEST_PLACEHOLDER = `{
  "apiVersion": "deployer.template-registry/v1",
  "kind": "TemplateRegistry",
  "source": { "id": "acme", "name": "Acme", "url": null, "trust": "trusted" },
  "templates": []
}`

function parseJson(value: string, label: string): unknown {
    try {
        return JSON.parse(value) as unknown
    } catch {
        throw new Error(`${label} is not valid JSON`)
    }
}

/**
 * Operator registry management: persisted sources, sync/publish/verify actions
 * and the event audit trail. Every action is server-gated; failures (missing
 * signing key, unreachable registry, invalid signature) show the typed error.
 */
export function RegistrySourcesPanel() {
    const sources = useRegistrySources()
    const events = useRegistryEvents({})
    const createSource = useCreateRegistrySource()
    const deleteSource = useDeleteRegistrySource()
    const importManifest = useImportRegistryManifest()
    const syncSource = useSyncRegistrySource()
    const publishManifest = usePublishRegistryManifest()
    const verifySignature = useVerifyRegistrySignature()

    const [sourceId, setSourceId] = useState('')
    const [sourceName, setSourceName] = useState('')
    const [sourceUrl, setSourceUrl] = useState('')
    const [sourceTrust, setSourceTrust] = useState<'trusted' | 'untrusted'>(
        'trusted'
    )
    const [sourcePublicKey, setSourcePublicKey] = useState('')
    const [selectedSource, setSelectedSource] = useState('')
    const [manifestJson, setManifestJson] = useState(MANIFEST_PLACEHOLDER)
    const [signatureJson, setSignatureJson] = useState('')
    const [localError, setLocalError] = useState<string | null>(null)

    const sourceList = sources.data?.sources ?? []
    const eventList = events.data?.events ?? []
    const selected =
        selectedSource !== '' ? selectedSource : (sourceList[0]?.id ?? '')
    const anyPending =
        createSource.pending ||
        deleteSource.pending ||
        importManifest.pending ||
        syncSource.pending ||
        publishManifest.pending ||
        verifySignature.pending
    const mutationError =
        createSource.error?.message ??
        deleteSource.error?.message ??
        importManifest.error?.message ??
        syncSource.error?.message ??
        publishManifest.error?.message ??
        verifySignature.error?.message ??
        null

    const manifest = () => parseJson(manifestJson, 'Manifest')

    return (
        <Panel
            title="Registry sources"
            description="Platform operators manage trusted registry sources, sync manifests, publish signed envelopes and verify Ed25519 signatures."
            padded
        >
            <Stack gap={4}>
                {localError !== null || mutationError !== null ? (
                    <InlineAlert tone="danger" title="Registry action failed">
                        {localError ?? mutationError}
                    </InlineAlert>
                ) : null}

                <section className="space-y-2">
                    <h3 className="text-sm font-medium">Add source</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Source id">
                            <TextInput
                                value={sourceId}
                                onChange={(event) => {
                                    setSourceId(event.target.value)
                                }}
                            />
                        </Field>
                        <Field label="Name">
                            <TextInput
                                value={sourceName}
                                onChange={(event) => {
                                    setSourceName(event.target.value)
                                }}
                            />
                        </Field>
                        <Field label="URL (optional)">
                            <TextInput
                                value={sourceUrl}
                                onChange={(event) => {
                                    setSourceUrl(event.target.value)
                                }}
                            />
                        </Field>
                        <Field label="Trust">
                            <Select
                                value={sourceTrust}
                                onValueChange={(value) => {
                                    setSourceTrust(
                                        value as 'trusted' | 'untrusted'
                                    )
                                }}
                                options={[
                                    { value: 'trusted', label: 'trusted' },
                                    { value: 'untrusted', label: 'untrusted' },
                                ]}
                            />
                        </Field>
                    </div>
                    <Field label="Public key (Ed25519 PEM or base64 SPKI, optional)">
                        <Textarea
                            rows={2}
                            value={sourcePublicKey}
                            onChange={(event) => {
                                setSourcePublicKey(event.target.value)
                            }}
                        />
                    </Field>
                    <Button
                        variant="secondary"
                        loading={createSource.pending}
                        disabled={
                            anyPending ||
                            sourceId.trim() === '' ||
                            sourceName.trim() === ''
                        }
                        onClick={() => {
                            setLocalError(null)
                            createSource.mutate({
                                id: sourceId,
                                name: sourceName,
                                trust: sourceTrust,
                                url: sourceUrl.trim() === '' ? null : sourceUrl,
                                publicKey:
                                    sourcePublicKey.trim() === ''
                                        ? null
                                        : sourcePublicKey,
                            })
                        }}
                    >
                        Add registry source
                    </Button>
                </section>

                <section className="space-y-2">
                    <h3 className="text-sm font-medium">Sources</h3>
                    {sources.isError ? (
                        <InlineAlert
                            tone="danger"
                            title="Sources failed to load"
                        >
                            {sources.error.message}
                        </InlineAlert>
                    ) : sourceList.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No persisted registry sources yet.
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {sourceList.map((source) => (
                                <li
                                    key={source.id}
                                    className="border-border flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-medium">
                                                {source.name}
                                            </span>
                                            <Badge>{source.id}</Badge>
                                            <Badge>{source.trust}</Badge>
                                            <StatusMark
                                                tone={
                                                    source.lastSyncStatus ===
                                                    'succeeded'
                                                        ? 'live'
                                                        : source.lastSyncStatus ===
                                                                'failed' ||
                                                            source.lastSyncStatus ===
                                                                'refused'
                                                          ? 'fault'
                                                          : 'idle'
                                                }
                                                word={
                                                    source.lastSyncStatus ??
                                                    'Never synced'
                                                }
                                            />
                                        </div>
                                        <p className="text-muted-foreground text-sm">
                                            {source.url ?? 'No URL configured'}
                                            {source.keyFingerprint === null
                                                ? ''
                                                : ` · key ${source.keyFingerprint.slice(0, 16)}`}
                                        </p>
                                        {source.lastSyncError !== null ? (
                                            <p className="text-muted-foreground text-sm">
                                                {source.lastSyncError}
                                            </p>
                                        ) : null}
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            loading={syncSource.pending}
                                            disabled={anyPending}
                                            onClick={() => {
                                                setLocalError(null)
                                                syncSource.mutate({
                                                    sourceId: source.id,
                                                    allowUntrusted: false,
                                                })
                                            }}
                                        >
                                            Sync
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            disabled={anyPending}
                                            onClick={() => {
                                                setLocalError(null)
                                                deleteSource.mutate({
                                                    sourceId: source.id,
                                                })
                                            }}
                                        >
                                            Delete
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>

                <section className="space-y-2">
                    <h3 className="text-sm font-medium">
                        Manifest import / publish / verify
                    </h3>
                    <Field label="Source">
                        <Select
                            value={selected}
                            onValueChange={setSelectedSource}
                            options={sourceList.map((source) => ({
                                value: source.id,
                                label: `${source.name} (${source.id})`,
                            }))}
                        />
                    </Field>
                    <Field label="Manifest (JSON)">
                        <Textarea
                            rows={7}
                            value={manifestJson}
                            onChange={(event) => {
                                setManifestJson(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Signature envelope (JSON, optional for verify)">
                        <Textarea
                            rows={3}
                            value={signatureJson}
                            onChange={(event) => {
                                setSignatureJson(event.target.value)
                            }}
                        />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="secondary"
                            loading={importManifest.pending}
                            disabled={anyPending}
                            onClick={() => {
                                setLocalError(null)
                                try {
                                    importManifest.mutate({
                                        manifest: manifest() as never,
                                        allowUntrusted: false,
                                    })
                                } catch (error) {
                                    setLocalError(
                                        error instanceof Error
                                            ? error.message
                                            : 'Invalid manifest'
                                    )
                                }
                            }}
                        >
                            Import manifest
                        </Button>
                        <Button
                            variant="secondary"
                            loading={publishManifest.pending}
                            disabled={anyPending || selected === ''}
                            onClick={() => {
                                setLocalError(null)
                                try {
                                    publishManifest.mutate({
                                        sourceId: selected,
                                        manifest: manifest() as never,
                                    })
                                } catch (error) {
                                    setLocalError(
                                        error instanceof Error
                                            ? error.message
                                            : 'Invalid manifest'
                                    )
                                }
                            }}
                        >
                            Publish signed
                        </Button>
                        <Button
                            variant="secondary"
                            loading={verifySignature.pending}
                            disabled={anyPending || selected === ''}
                            onClick={() => {
                                setLocalError(null)
                                try {
                                    const signature =
                                        signatureJson.trim() === ''
                                            ? null
                                            : parseJson(
                                                  signatureJson,
                                                  'Signature'
                                              )
                                    verifySignature.mutate({
                                        sourceId: selected,
                                        manifest: manifest() as never,
                                        signature: signature as never,
                                    })
                                } catch (error) {
                                    setLocalError(
                                        error instanceof Error
                                            ? error.message
                                            : 'Invalid signature JSON'
                                    )
                                }
                            }}
                        >
                            Verify signature
                        </Button>
                    </div>
                </section>

                <section className="space-y-2">
                    <h3 className="text-sm font-medium">Recent events</h3>
                    {eventList.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No registry events recorded yet.
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {eventList.slice(0, 20).map((event) => (
                                <li
                                    key={event.id}
                                    className="border-border rounded-lg border p-2 text-sm"
                                >
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Badge>{event.action}</Badge>
                                        <StatusMark
                                            tone={
                                                event.status === 'succeeded'
                                                    ? 'live'
                                                    : 'fault'
                                            }
                                            word={registryEventStateWord(
                                                event.status
                                            )}
                                        />
                                        <span className="text-muted-foreground">
                                            {event.sourceId}
                                            {event.signatureStatus === null
                                                ? ''
                                                : ` · signature ${event.signatureStatus}`}
                                            {event.manifestDigest === null
                                                ? ''
                                                : ` · ${event.manifestDigest.slice(0, 12)}`}
                                        </span>
                                    </div>
                                    {event.error !== null ? (
                                        <p className="text-muted-foreground mt-1">
                                            {event.error}
                                        </p>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            </Stack>
        </Panel>
    )
}
