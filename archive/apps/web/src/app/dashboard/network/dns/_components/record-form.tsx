'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { Form, FormField } from '@/components/forms'
import {
    useCloudflareCreateRecord,
    useCloudflareUpdateRecord,
} from '@/domains/dns-providers/hooks'
import { notify } from '@/lib/notify'

import { contentError, isEditableType } from '../_utils/records'
import { DNS_RECORD_TYPES, type DnsRecordType } from '../route.info'

export interface EditableRecord {
    id: string
    type: string
    name: string
    content: string
    ttl: number
    proxied?: boolean
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The provider refused the change.'
}

/**
 * One record editor, used inline for create and for edit.
 *
 * Only the four types the contract accepts are written here, and an edit keeps
 * the row's own type: the server refuses a type change, so the control is
 * disabled with the reason stated instead of failing after submit. A record of
 * another type is not editable in this surface at all (the table says so).
 *
 * Inline, never in a dialog: creating or editing an object is not a decision
 * (`AUDIT §4.4`).
 */
export function RecordForm({
    providerId,
    zoneId,
    zoneName,
    record,
    onClose,
}: {
    providerId: string
    zoneId: string
    zoneName: string
    record?: EditableRecord
    onClose: () => void
}) {
    const create = useCloudflareCreateRecord()
    const update = useCloudflareUpdateRecord()
    const [type, setType] = useState<DnsRecordType>(
        record !== undefined && isEditableType(record.type) ? record.type : 'A'
    )
    const [name, setName] = useState(record?.name ?? '')
    const [content, setContent] = useState(record?.content ?? '')
    const [ttl, setTtl] = useState(
        record === undefined || record.ttl === 1 ? '' : String(record.ttl)
    )
    const [proxied, setProxied] = useState(record?.proxied ?? false)
    const [failure, setFailure] = useState<string | null>(null)

    const pending = create.isPending || update.isPending
    const editing = record !== undefined

    async function submit() {
        const parsedTtl = ttl.trim() === '' ? undefined : Number(ttl)
        const body = {
            type,
            name,
            content,
            ttl: parsedTtl,
            proxied: type === 'TXT' ? undefined : proxied,
        }
        setFailure(null)
        try {
            if (record === undefined) {
                await create.mutateAsync({
                    params: { providerId, zoneId },
                    body,
                })
                notify.done(
                    `Created ${type} ${name}`,
                    `Written to ${zoneName}.`
                )
            } else {
                // `PATCH` on the same id: the row keeps its identity, so nothing
                // that resolves the name sees it disappear (`wave-3/16` §4 #1).
                await update.mutateAsync({
                    params: { providerId, zoneId, id: record.id },
                    body,
                })
                notify.done(
                    `Updated ${type} ${name}`,
                    `Edited in place in ${zoneName}.`
                )
            }
            onClose()
        } catch (error) {
            setFailure(messageOf(error))
        }
    }

    return (
        <Form
            pending={pending}
            onSubmit={() => {
                void submit()
            }}
            className="space-y-3 border-l-2 py-2 pl-3"
        >
            <p className="text-sm font-medium">
                {editing ? `Edit ${record.name}` : 'New record'}{' '}
                <span className="text-muted-foreground font-normal">
                    in <code className="font-mono">{zoneName}</code>
                </span>
            </p>

            <div className="space-y-1.5">
                <Label htmlFor="record-type">Type</Label>
                <Select
                    value={type}
                    disabled={editing || pending}
                    onValueChange={(next) => {
                        if (isEditableType(next)) setType(next)
                    }}
                >
                    <SelectTrigger id="record-type">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {DNS_RECORD_TYPES.map((option) => (
                            <SelectItem key={option} value={option}>
                                {option}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">
                    {editing
                        ? 'Saved over this record: the type and the name stay, and nothing is deleted first.'
                        : 'A, AAAA, CNAME or TXT.'}
                </p>
            </div>

            <FormField
                label="Name"
                hint={`The full record name, e.g. apps.${zoneName} or ${zoneName}.`}
                required
                validate={(value) =>
                    value.trim() === '' ? 'A record needs a name.' : undefined
                }
            >
                <Input
                    value={name}
                    autoComplete="off"
                    disabled={pending}
                    spellCheck={false}
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                />
            </FormField>

            <FormField
                label="Content"
                hint={
                    type === 'A'
                        ? 'An IPv4 address.'
                        : type === 'AAAA'
                          ? 'An IPv6 address.'
                          : type === 'CNAME'
                            ? 'The target hostname.'
                            : 'The text value.'
                }
                required
                validate={(value) => contentError(type, value)}
            >
                <Input
                    value={content}
                    autoComplete="off"
                    disabled={pending}
                    spellCheck={false}
                    onChange={(event) => {
                        setContent(event.target.value)
                    }}
                />
            </FormField>

            <FormField
                label="TTL"
                hint="Seconds. Empty or 1 means automatic."
                validate={(value) => {
                    const trimmed = value.trim()
                    if (trimmed === '') return undefined
                    const parsed = Number(trimmed)
                    return Number.isInteger(parsed) && parsed >= 1
                        ? undefined
                        : 'TTL is a whole number of seconds, 1 or more.'
                }}
            >
                <Input
                    value={ttl}
                    inputMode="numeric"
                    autoComplete="off"
                    disabled={pending}
                    placeholder="auto"
                    onChange={(event) => {
                        setTtl(event.target.value)
                    }}
                />
            </FormField>

            {type === 'TXT' ? (
                <p className="text-muted-foreground text-xs">
                    A TXT record carries no proxy setting.
                </p>
            ) : (
                <div className="flex items-center gap-2">
                    <Switch
                        id="record-proxied"
                        checked={proxied}
                        disabled={pending}
                        onCheckedChange={setProxied}
                    />
                    <label
                        htmlFor="record-proxied"
                        className="text-sm font-normal"
                    >
                        Proxy through the provider
                    </label>
                </div>
            )}

            {failure === null ? null : (
                <p role="alert" className="text-destructive text-sm">
                    {failure}
                </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={pending}>
                    {pending
                        ? 'Saving…'
                        : editing
                          ? 'Save record'
                          : 'Create record'}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={onClose}
                >
                    Cancel
                </Button>
            </div>
        </Form>
    )
}
