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
    useCreateNotificationChannel,
    useUpdateNotificationChannel,
    type NotificationChannel,
} from '@/domains/notifications/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

const KINDS = [
    { value: 'slack', label: 'Slack' },
    { value: 'discord', label: 'Discord' },
    { value: 'webhook', label: 'Webhook' },
    { value: 'push', label: 'Web push' },
] as const

type Kind = (typeof KINDS)[number]['value']

/** Slack/Discord/webhook post to a URL; push delivers to accounts' devices. */
const URL_KINDS: readonly Kind[] = ['slack', 'discord', 'webhook']

/**
 * Create or edit one delivery channel (`OBS-013`).
 *
 * Mounted only while open, so the form initialises from `channel` once — no
 * effect syncing props into state. The target is write-only on the API: editing
 * without typing a new URL keeps the stored one.
 */
export function ChannelDialog({
    channel,
    onClose,
}: {
    channel?: NotificationChannel
    onClose: () => void
}) {
    const create = useCreateNotificationChannel()
    const update = useUpdateNotificationChannel()
    const editing = channel !== undefined
    const [kind, setKind] = useState<Kind>(channel?.kind ?? 'slack')
    const [name, setName] = useState(channel?.name ?? '')
    const [url, setUrl] = useState('')
    const [signingSecret, setSigningSecret] = useState('')
    const [userIds, setUserIds] = useState('')
    const [enabled, setEnabled] = useState(channel?.enabled ?? true)

    const needsUrl = URL_KINDS.includes(kind)
    // On edit only a change of kind needs a fresh target: omitting `url` keeps
    // the stored one, but a new kind would keep a target it cannot use.
    const kindChanged = editing && channel.kind !== kind
    const needsNewTarget = !editing || kindChanged
    const canSubmit =
        name.trim().length > 0 &&
        (!needsUrl || !needsNewTarget || url.trim().length > 0) &&
        (kind !== 'push' || !needsNewTarget || userIds.trim().length > 0)

    const submit = async () => {
        const body = {
            kind,
            name: name.trim(),
            enabled,
            ...(needsUrl && url.trim().length > 0 ? { url: url.trim() } : {}),
            ...(kind === 'webhook' && signingSecret.trim().length > 0
                ? { signingSecret: signingSecret.trim() }
                : {}),
            ...(kind === 'push' && userIds.trim().length > 0
                ? {
                      userIds: userIds
                          .split(',')
                          .map((id) => id.trim())
                          .filter((id) => id.length > 0),
                  }
                : {}),
        }
        try {
            if (editing) {
                await update.mutateAsync({ params: { id: channel.id }, body })
                toast.success('Channel updated')
            } else {
                await create.mutateAsync({ ...body, scope: 'platform' })
                toast.success('Channel created')
            }
            onClose()
        } catch (error) {
            toast.error(getErrorMessage(error))
        }
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {editing ? 'Edit channel' : 'Add a notification channel'}
                    </DialogTitle>
                    <DialogDescription>
                        Platform channels see every project. The target is stored
                        encrypted and never read back; the list shows a mask only.
                    </DialogDescription>
                </DialogHeader>
                <form
                    id="channel-form"
                    className="space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault()
                        void submit()
                    }}
                >
                    <div className="space-y-2">
                        <Label htmlFor="channel-name">Name</Label>
                        <Input
                            id="channel-name"
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                            placeholder="Ops Slack"
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="channel-kind">Kind</Label>
                        <Select
                            value={kind}
                            onValueChange={(value) => {
                                setKind(value as Kind)
                            }}
                        >
                            <SelectTrigger id="channel-kind">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {KINDS.map((entry) => (
                                    <SelectItem
                                        key={entry.value}
                                        value={entry.value}
                                    >
                                        {entry.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    {needsUrl ? (
                        <div className="space-y-2">
                            <Label htmlFor="channel-url">
                                {kind === 'webhook'
                                    ? 'Endpoint URL'
                                    : 'Webhook URL'}
                            </Label>
                            <Input
                                id="channel-url"
                                type="url"
                                value={url}
                                onChange={(event) => {
                                    setUrl(event.target.value)
                                }}
                                placeholder="https://…"
                            />
                            {editing ? (
                                <p className="text-muted-foreground text-xs">
                                    {kindChanged
                                        ? 'Changing the kind requires the new target.'
                                        : 'Leave empty to keep the stored target.'}
                                </p>
                            ) : null}
                        </div>
                    ) : null}
                    {kind === 'webhook' ? (
                        <div className="space-y-2">
                            <Label htmlFor="channel-secret">
                                Signing secret (optional)
                            </Label>
                            <Input
                                id="channel-secret"
                                type="password"
                                value={signingSecret}
                                onChange={(event) => {
                                    setSigningSecret(event.target.value)
                                }}
                                placeholder="16–256 characters"
                            />
                        </div>
                    ) : null}
                    {kind === 'push' ? (
                        <div className="space-y-2">
                            <Label htmlFor="channel-users">
                                Recipient account ids
                            </Label>
                            <Input
                                id="channel-users"
                                value={userIds}
                                onChange={(event) => {
                                    setUserIds(event.target.value)
                                }}
                                placeholder="user-1, user-2"
                            />
                            {editing && !kindChanged ? (
                                <p className="text-muted-foreground text-xs">
                                    Leave empty to keep the stored recipients.
                                </p>
                            ) : null}
                        </div>
                    ) : null}
                    <div className="flex items-center justify-between">
                        <Label htmlFor="channel-enabled">Enabled</Label>
                        <Switch
                            id="channel-enabled"
                            checked={enabled}
                            onCheckedChange={setEnabled}
                        />
                    </div>
                </form>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        form="channel-form"
                        disabled={
                            !canSubmit || create.isPending || update.isPending
                        }
                    >
                        {create.isPending || update.isPending
                            ? 'Saving…'
                            : editing
                              ? 'Save'
                              : 'Create'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
