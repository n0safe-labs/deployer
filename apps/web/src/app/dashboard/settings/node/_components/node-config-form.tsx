'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { Form, FormField } from '@/components/forms'

import type { useNodeConfigForm } from './use-node-config-form'

const SELECT_CLASS =
    'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors'

function isUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
        return false
    }
}

function databaseUrlError(value: string): string | undefined {
    if (!value.trim()) return undefined
    if (!/^postgres(ql)?:\/\//.test(value.trim())) {
        return 'Start with postgres:// or postgresql://.'
    }
    return undefined
}

function meshUrlsError(value: string): string | undefined {
    const urls = value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    const bad = urls.find((url) => !isUrl(url))
    return bad ? `"${bad}" is not an http(s) URL.` : undefined
}

/** The editor for the persisted node configuration. Saving writes the config file; nothing restarts by itself. */
export function NodeConfigForm({
    form,
}: {
    form: ReturnType<typeof useNodeConfigForm>
}) {
    const f = form.fields
    const [revealDb, setRevealDb] = useState(false)
    const dbError = databaseUrlError(f.databaseUrl[0])
    const meshError = meshUrlsError(f.meshUrls[0])
    const hasErrors = (dbError?.length ?? 0) > 0 || (meshError?.length ?? 0) > 0
    return (
        <Form
            className="space-y-4"
            pending={form.saving}
            onSubmit={() => {
                if (hasErrors) return
                void form.save()
            }}
        >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                <FormField
                    id="node-config-id"
                    label="Node ID"
                    hint="This node's identity in the mesh. Changing it makes peers see a new node."
                >
                    <Input
                        id="node-config-id"
                        value={f.nodeId[0]}
                        onChange={(e) => {
                            f.nodeId[1](e.target.value)
                        }}
                        placeholder="UUID"
                        className="font-mono text-xs"
                    />
                </FormField>
                <FormField
                    id="node-config-strategy"
                    label="Strategy"
                    hint="local: this node owns its data. remote: it joins an existing mesh through the URLs below."
                >
                    <select
                        id="node-config-strategy"
                        className={SELECT_CLASS}
                        value={f.strategy[0]}
                        onChange={(e) => {
                            f.strategy[1](
                                e.target.value === 'remote' ? 'remote' : 'local'
                            )
                        }}
                    >
                        <option value="local">local</option>
                        <option value="remote">remote</option>
                    </select>
                </FormField>
                <FormField id="node-config-region" label="Region">
                    <Input
                        id="node-config-region"
                        value={f.region[0]}
                        onChange={(e) => {
                            f.region[1](e.target.value)
                        }}
                        placeholder="e.g. eu-west-1"
                        className="text-xs"
                    />
                </FormField>
                <FormField id="node-config-zone" label="Zone">
                    <Input
                        id="node-config-zone"
                        value={f.zone[0]}
                        onChange={(e) => {
                            f.zone[1](e.target.value)
                        }}
                        placeholder="e.g. eu-west-1a"
                        className="text-xs"
                    />
                </FormField>
                <FormField id="node-config-version" label="Version">
                    <Input
                        id="node-config-version"
                        value={f.version[0]}
                        onChange={(e) => {
                            f.version[1](e.target.value)
                        }}
                        placeholder="e.g. 1.0.0"
                        className="text-xs"
                    />
                </FormField>
                <FormField
                    id="node-config-roles"
                    label="Roles (comma-separated)"
                    hint="What this node does for the mesh, e.g. edge, relay."
                >
                    <Input
                        id="node-config-roles"
                        value={f.roles[0]}
                        onChange={(e) => {
                            f.roles[1](e.target.value)
                        }}
                        placeholder="edge, relay"
                        className="text-xs"
                    />
                </FormField>
                <FormField
                    id="node-config-routing"
                    label="Routing mode"
                    hint="What the mesh optimises when it picks a path through this node."
                >
                    <select
                        id="node-config-routing"
                        className={SELECT_CLASS}
                        value={f.routingMode[0]}
                        onChange={(e) => {
                            f.routingMode[1](e.target.value)
                        }}
                    >
                        <option value="">Default</option>
                        <option value="latency">latency</option>
                        <option value="balanced">balanced</option>
                        <option value="throughput">throughput</option>
                        <option value="resilience">resilience</option>
                    </select>
                </FormField>
                <FormField
                    id="node-config-consistency"
                    label="Consistency mode"
                    hint="Behaviour during a network split: keep serving (AP) or stop to stay correct (CP)."
                >
                    <select
                        id="node-config-consistency"
                        className={SELECT_CLASS}
                        value={f.consistencyMode[0]}
                        onChange={(e) => {
                            f.consistencyMode[1](e.target.value)
                        }}
                    >
                        <option value="">Default</option>
                        <option value="ap">AP (eventual)</option>
                        <option value="cp">CP (strong)</option>
                        <option value="hybrid">hybrid</option>
                    </select>
                </FormField>
            </div>
            <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                    <FormField
                        id="node-config-db-url"
                        label="Database URL"
                        hint="Stored in plain text in the node's configuration file — masked here; reveal only when you need to edit it. Test it first in the Database section."
                        validate={databaseUrlError}
                    >
                        <Input
                            type={revealDb ? 'text' : 'password'}
                            value={f.databaseUrl[0]}
                            onChange={(e) => {
                                f.databaseUrl[1](e.target.value)
                            }}
                            placeholder="postgresql://..."
                            className="font-mono text-xs"
                            autoComplete="off"
                        />
                    </FormField>
                </div>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="mb-5 size-8 shrink-0"
                    aria-label={
                        revealDb ? 'Hide database URL' : 'Reveal database URL'
                    }
                    aria-pressed={revealDb}
                    onClick={() => {
                        setRevealDb((value) => !value)
                    }}
                >
                    {revealDb ? (
                        <EyeOff aria-hidden className="size-4" />
                    ) : (
                        <Eye aria-hidden className="size-4" />
                    )}
                </Button>
            </div>
            <FormField
                id="node-config-mesh-urls"
                label="Mesh URLs (one per line)"
                hint="Where this node looks to rejoin the mesh after a restart."
                validate={meshUrlsError}
            >
                <Textarea
                    className="min-h-15 font-mono text-xs"
                    value={f.meshUrls[0]}
                    onChange={(e) => {
                        f.meshUrls[1](e.target.value)
                    }}
                    placeholder={'https://mesh-1:3001\nhttps://mesh-2:3001'}
                    rows={3}
                />
            </FormField>
            <div className="flex gap-2">
                <Button
                    type="submit"
                    size="sm"
                    disabled={form.saving || hasErrors}
                    aria-describedby={
                        hasErrors ? 'node-config-save-reason' : undefined
                    }
                >
                    {form.saving ? 'Saving…' : 'Save configuration'}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={form.cancel}
                >
                    Cancel
                </Button>
            </div>
            {hasErrors ? (
                <p
                    id="node-config-save-reason"
                    className="text-muted-foreground text-xs"
                >
                    Fix the highlighted fields to save.
                </p>
            ) : null}
        </Form>
    )
}
