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

import { useCloudflareCreateTunnel } from '@/domains/dns-providers/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

export interface ZoneOption {
    id: string
    name: string
}

/** Creates a tunnel on the account and (when a zone is picked) the CNAME that points at it. */
export function CreateTunnelDialog({
    providerId,
    zones,
    zonesError,
    onClose,
}: {
    providerId: string
    zones: readonly ZoneOption[]
    zonesError: string | null
    onClose: () => void
}) {
    const createTunnel = useCloudflareCreateTunnel()
    const [name, setName] = useState('')
    const [zoneId, setZoneId] = useState('')
    const [subdomain, setSubdomain] = useState('')
    const [failure, setFailure] = useState<string | null>(null)
    const zone = zones.find((z) => z.id === zoneId)
    const hostname = zone
        ? subdomain.trim()
            ? `${subdomain.trim()}.${zone.name}`
            : zone.name
        : ''

    const submit = async () => {
        if (!zone) {
            setFailure('Pick the zone the tunnel hostname lives in.')
            return
        }
        setFailure(null)
        try {
            const result = await createTunnel.mutateAsync({
                params: { providerId },
                body: {
                    name:
                        name.trim() ||
                        `deployer-tunnel-${Date.now().toString().slice(-6)}`,
                    hostname,
                },
            })
            toast.success(
                `Tunnel “${result.tunnel.name ?? (name.trim() === '' ? 'new tunnel' : name.trim())}” created`
            )
            onClose()
        } catch (err) {
            setFailure(getErrorMessage(err, 'Cloudflare refused the tunnel.'))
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
                    <DialogTitle>Create a Cloudflare Tunnel</DialogTitle>
                    <DialogDescription>
                        The tunnel is created on Cloudflare and a CNAME for its
                        hostname is added to the zone you pick.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="space-y-1.5">
                        <Label htmlFor="tun-name">Tunnel name</Label>
                        <Input
                            id="tun-name"
                            placeholder="deployer-node"
                            value={name}
                            onChange={(e) => {
                                setName(e.target.value)
                            }}
                        />
                        <p className="text-muted-foreground text-sm">
                            Optional. A name is generated when empty.
                        </p>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="tun-zone">Zone</Label>
                        {zonesError ? (
                            <p
                                role="alert"
                                className="text-destructive text-sm"
                            >
                                Could not list zones: {zonesError} The token
                                needs Zone → Zone → Read.
                            </p>
                        ) : (
                            <Select
                                value={zoneId}
                                onValueChange={setZoneId}
                                disabled={zones.length === 0}
                            >
                                <SelectTrigger id="tun-zone">
                                    <SelectValue
                                        placeholder={
                                            zones.length === 0
                                                ? 'No zones on this account'
                                                : 'Select a zone'
                                        }
                                    />
                                </SelectTrigger>
                                <SelectContent>
                                    {zones.map((z) => (
                                        <SelectItem key={z.id} value={z.id}>
                                            {z.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="tun-sub">
                            Subdomain{' '}
                            <span className="text-muted-foreground font-normal">
                                (optional)
                            </span>
                        </Label>
                        <div className="flex items-center gap-1.5">
                            <Input
                                id="tun-sub"
                                className="flex-1 font-mono text-sm"
                                placeholder="node"
                                value={subdomain}
                                onChange={(e) => {
                                    setSubdomain(e.target.value)
                                }}
                                disabled={!zone}
                            />
                            <span className="text-muted-foreground text-sm">
                                .{zone?.name ?? 'zone'}
                            </span>
                        </div>
                        <p className="text-muted-foreground text-sm">
                            {hostname ? (
                                <>
                                    Reachable at{' '}
                                    <code className="font-mono">
                                        {hostname}
                                    </code>
                                    .
                                </>
                            ) : (
                                'Select a zone first.'
                            )}
                        </p>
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
                    <Button
                        onClick={() => void submit()}
                        disabled={createTunnel.isPending}
                    >
                        {createTunnel.isPending ? 'Creating…' : 'Create tunnel'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
