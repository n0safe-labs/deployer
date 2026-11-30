'use client'

import { Loader2, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { Form, FormField, FormSheet } from '@/components/forms'

import { AutocompleteField } from '../steps/autocomplete-field'

export const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT'] as const
export type RecordType = (typeof RECORD_TYPES)[number]

export function isRecordType(value: string): value is RecordType {
    return (RECORD_TYPES as readonly string[]).includes(value)
}

export interface ProvisionPayload {
    name: string
    type: RecordType
    content: string
    ttl?: number
    proxied?: boolean
}

/** Dialog to auto-provision a DNS record in the resolved zone. */
export function ProvisionRecordDialog({
    zoneName,
    onProvision,
    pending,
}: {
    zoneName: string
    onProvision: (payload: ProvisionPayload) => Promise<boolean>
    pending: boolean
}) {
    const [open, setOpen] = useState(false)
    const [name, setName] = useState('')
    const [type, setType] = useState<RecordType>('CNAME')
    const [content, setContent] = useState('')
    const [ttl, setTtl] = useState('')
    const [proxied, setProxied] = useState(true)

    // Autocomplete presets: `sub.zone`, `@` (zone root), `*` (wildcard).
    const presets = useMemo(() => ['@', '*', `www.${zoneName}`], [zoneName])

    const handleProvision = async () => {
        if (!name.trim() || !content.trim()) {
            toast.error('Record name and content are required')
            return
        }
        const parsedTtl = ttl.trim() ? Number(ttl) : undefined
        if (
            parsedTtl !== undefined &&
            (!Number.isInteger(parsedTtl) || parsedTtl < 1)
        ) {
            toast.error('TTL must be a whole number of seconds, 1 or more')
            return
        }
        const ok = await onProvision({
            name: name.trim(),
            type,
            content: content.trim(),
            ttl: parsedTtl,
            proxied,
        })
        if (ok) {
            setOpen(false)
            setName('')
            setContent('')
            setTtl('')
        }
    }

    return (
        <>
            <Button
                size="sm"
                onClick={() => {
                    setOpen(true)
                }}
            >
                <Plus aria-hidden className="mr-1.5 size-4" />
                Create record
            </Button>
            <FormSheet
                open={open}
                onOpenChange={setOpen}
                title="Create DNS record"
                description={`Create a record in zone ${zoneName} via the DNS provider.`}
                pending={pending}
                footer={
                    <>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                                setOpen(false)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            form="provision-record-form"
                            disabled={pending}
                        >
                            {pending ? (
                                <Loader2 aria-hidden className="mr-1.5 size-4 animate-spin motion-reduce:animate-none" />
                            ) : (
                                <Plus aria-hidden className="mr-1.5 size-4" />
                            )}
                            Create record
                        </Button>
                    </>
                }
            >
                <Form
                    id="provision-record-form"
                    pending={pending}
                    onSubmit={() => {
                        void handleProvision()
                    }}
                    className="grid gap-4"
                >
                    <FormField
                        label="Record name"
                        id="provision-record-name"
                        required
                        hint="Use @ for the zone root, * for a wildcard, or a subdomain."
                        validate={(value) =>
                            value.trim() ? undefined : 'Enter a record name.'
                        }
                    >
                        <AutocompleteField
                            id="provision-record-name"
                            value={name}
                            onChange={setName}
                            options={presets}
                            placeholder={`e.g. api or api.${zoneName}`}
                            searchPlaceholder="Type a subdomain or full name…"
                            allowCustom
                        />
                    </FormField>
                    <div className="grid grid-cols-2 gap-3">
                        <FormField
                            label="Type"
                            id="provision-record-type"
                            required
                        >
                            <Select
                                value={type}
                                onValueChange={(v) => {
                                    if (isRecordType(v)) setType(v)
                                }}
                            >
                                <SelectTrigger id="provision-record-type">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {RECORD_TYPES.map((t) => (
                                        <SelectItem key={t} value={t}>
                                            {t}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </FormField>
                        <FormField
                            label="TTL (seconds)"
                            hint="Leave empty for the provider default."
                            validate={(value) =>
                                value.trim() === ''
                                    ? undefined
                                    : Number.isInteger(Number(value)) &&
                                        Number(value) > 0
                                      ? undefined
                                      : 'Enter a whole number of seconds.'
                            }
                        >
                            <Input
                                type="number"
                                min="1"
                                step="1"
                                inputMode="numeric"
                                value={ttl}
                                onChange={(e) => {
                                    setTtl(e.target.value)
                                }}
                                placeholder="Auto"
                            />
                        </FormField>
                    </div>
                    <FormField
                        label="Content"
                        required
                        hint={
                            type === 'CNAME'
                                ? 'The hostname this record points at.'
                                : type === 'A'
                                  ? 'The IPv4 address this record points at.'
                                  : 'The text value stored in the record.'
                        }
                        validate={(value) =>
                            value.trim() ? undefined : 'Enter the record content.'
                        }
                    >
                        <Input
                            value={content}
                            onChange={(e) => {
                                setContent(e.target.value)
                            }}
                            placeholder={
                                type === 'CNAME'
                                    ? 'target.example.com'
                                    : type === 'A'
                                      ? '1.2.3.4'
                                      : 'text value'
                            }
                            className="font-mono text-sm"
                        />
                    </FormField>
                    <FormField
                        label="Proxy through provider"
                        hint="Cloudflare orange-cloud: traffic is proxied and the origin is hidden."
                    >
                        <Switch
                            checked={proxied}
                            onCheckedChange={setProxied}
                        />
                    </FormField>
                </Form>
            </FormSheet>
        </>
    )
}
