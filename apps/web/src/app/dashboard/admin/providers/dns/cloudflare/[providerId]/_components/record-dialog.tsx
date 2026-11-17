'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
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

import {
    useCloudflareCreateRecord,
    useCloudflareUpdateRecord,
} from '@/domains/dns-providers/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

export interface DnsRecordRow {
    id: string
    type: string
    name: string
    content: string
    ttl: number
    proxied?: boolean
}

export const EDITABLE_TYPES = ['A', 'AAAA', 'CNAME', 'TXT'] as const
export type EditableType = (typeof EDITABLE_TYPES)[number]
export type EditableDnsRecord = DnsRecordRow & { type: EditableType }

function isEditableType(value: string): value is EditableType {
    return EDITABLE_TYPES.some((t) => t === value)
}

/** Only these types can be edited through the update contract; everything else has no Edit action. */
export function isEditableRecord(
    record: DnsRecordRow
): record is EditableDnsRecord {
    return isEditableType(record.type)
}

/** Create or edit one DNS record. Mounted only while open, so its fields always start from `record`. */
export function RecordDialog({
    providerId,
    zoneId,
    zoneName,
    record,
    onClose,
}: {
    providerId: string
    zoneId: string
    zoneName?: string
    /** The record being edited, or null to create. */
    record: EditableDnsRecord | null
    onClose: () => void
}) {
    const createRecord = useCloudflareCreateRecord()
    const updateRecord = useCloudflareUpdateRecord()
    const [type, setType] = useState<EditableType>(record?.type ?? 'A')
    const [name, setName] = useState(record?.name ?? '')
    const [content, setContent] = useState(record?.content ?? '')
    const [ttl, setTtl] = useState(
        record && record.ttl !== 1 ? String(record.ttl) : ''
    )
    const [proxied, setProxied] = useState(record?.proxied ?? true)
    const [submitted, setSubmitted] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)

    // Cloudflare cannot proxy TXT; never send the flag for it, and never offer the switch.
    const proxyable = type !== 'TXT'

    const ttlNumber = ttl.trim() ? Number(ttl.trim()) : 1
    const errors = {
        name: name.trim() ? undefined : 'Enter a record name',
        content: content.trim() ? undefined : 'Enter what the record points to',
        ttl:
            Number.isInteger(ttlNumber) && ttlNumber >= 1
                ? undefined
                : 'Use a whole number of seconds, or leave empty for Auto',
    }
    const invalid = Object.values(errors).some(Boolean)
    const pending = createRecord.isPending || updateRecord.isPending

    const save = async () => {
        setSubmitted(true)
        if (invalid) return
        setFailure(null)
        try {
            const body = {
                type,
                name: name.trim(),
                content: content.trim(),
                ttl: ttlNumber,
                proxied: proxyable ? proxied : false,
            }
            if (record) {
                // Edit in place: the API patches the record with its own type, so a rejected
                // change leaves the record exactly as it was.
                await updateRecord.mutateAsync({
                    params: { providerId, zoneId, id: record.id },
                    body,
                })
            } else {
                await createRecord.mutateAsync({
                    params: { providerId, zoneId },
                    body,
                })
            }
            toast.success(record ? 'Record updated' : 'Record created')
            onClose()
        } catch (err) {
            setFailure(
                getErrorMessage(err, 'Cloudflare refused the record.')
            )
        }
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>
                        {record ? 'Edit DNS record' : 'New DNS record'}
                    </DialogTitle>
                    <DialogDescription>
                        {record
                            ? 'Updates this record on Cloudflare. The type cannot change; a rejected change leaves the record as it was.'
                            : `Adds a record to ${zoneName ?? 'the selected zone'}.`}
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="space-y-1.5">
                        <Label htmlFor="rec-type">Type</Label>
                        <Select
                            value={type}
                            disabled={!!record}
                            onValueChange={(v) => {
                                if (isEditableType(v)) setType(v)
                            }}
                        >
                            <SelectTrigger id="rec-type">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {EDITABLE_TYPES.map((t) => (
                                    <SelectItem key={t} value={t}>
                                        {t}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {record ? (
                            <p className="text-muted-foreground text-sm">
                                An edit cannot change the record type. Delete
                                and recreate it to convert it.
                            </p>
                        ) : null}
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="rec-name">Name</Label>
                        <Input
                            id="rec-name"
                            className="font-mono text-sm"
                            placeholder="app or app.example.com"
                            value={name}
                            onChange={(e) => {
                                setName(e.target.value)
                            }}
                            aria-invalid={submitted && !!errors.name}
                        />
                        <p className="text-muted-foreground text-sm">
                            A bare name such as{' '}
                            <code className="font-mono">app</code> is created
                            under {zoneName ?? 'the zone'}.
                        </p>
                        {submitted && errors.name ? (
                            <p
                                role="alert"
                                className="text-destructive text-sm"
                            >
                                {errors.name}
                            </p>
                        ) : null}
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="rec-content">Content</Label>
                        <Input
                            id="rec-content"
                            className="font-mono text-sm"
                            placeholder="203.0.113.10, a hostname or a TXT value"
                            value={content}
                            onChange={(e) => {
                                setContent(e.target.value)
                            }}
                            aria-invalid={submitted && !!errors.content}
                        />
                        {submitted && errors.content ? (
                            <p
                                role="alert"
                                className="text-destructive text-sm"
                            >
                                {errors.content}
                            </p>
                        ) : null}
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-1.5">
                            <Label htmlFor="rec-ttl">TTL (seconds)</Label>
                            <Input
                                id="rec-ttl"
                                inputMode="numeric"
                                className="font-mono text-sm"
                                placeholder="Auto"
                                value={ttl}
                                onChange={(e) => {
                                    setTtl(e.target.value)
                                }}
                                aria-invalid={submitted && !!errors.ttl}
                            />
                            {submitted && errors.ttl ? (
                                <p
                                    role="alert"
                                    className="text-destructive text-sm"
                                >
                                    {errors.ttl}
                                </p>
                            ) : null}
                        </div>
                        {proxyable ? (
                            <div className="flex items-center gap-2 self-end pb-2">
                                <Switch
                                    id="rec-proxied"
                                    checked={proxied}
                                    onCheckedChange={setProxied}
                                />
                                <Label htmlFor="rec-proxied">
                                    Proxied through Cloudflare
                                </Label>
                            </div>
                        ) : null}
                    </div>
                    {failure ? (
                        <p
                            role="alert"
                            className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
                        >
                            {failure}
                        </p>
                    ) : null}
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button onClick={() => void save()} disabled={pending}>
                        {pending
                            ? 'Saving…'
                            : record
                              ? 'Save changes'
                              : 'Create record'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
