import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

interface NetworkItem {
    networkId: string
    name: string
    driver: string
    scope: string
    ipv4: string | null
    gateway: string | null
    dnsServers: string[]
    dnsSearch: string[]
}

interface DockerContainerNetworkTabProps {
    networks: NetworkItem[]
    portMappings: {
        hostIp: string
        hostPort: number | null
        containerPort: number
        protocol: string
    }[]
}

export function DockerContainerNetworkTab({
    networks,
    portMappings,
}: DockerContainerNetworkTabProps) {
    return (
        <div className="space-y-3 text-sm">
            <div className="rounded border p-3">
                <p className="text-muted-foreground text-xs">Port mappings</p>
                <div className="mt-2 flex flex-wrap gap-2">
                    {portMappings.map((port) => (
                        <Badge
                            key={`${String(port.containerPort)}-${port.protocol}-${String(port.hostPort)}`}
                            variant="outline"
                        >
                            {port.hostIp}:
                            {port.hostPort === null
                                ? '—'
                                : String(port.hostPort)}{' '}
                            → {String(port.containerPort)}/{port.protocol}
                        </Badge>
                    ))}
                </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
                {networks.map((network) => (
                    <div
                        key={network.networkId}
                        className="space-y-2 rounded border p-3"
                    >
                        <div className="flex items-center justify-between">
                            <p className="font-medium">{network.name}</p>
                            <Badge variant="outline">
                                {network.driver}/{network.scope}
                            </Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                            <div>
                                <span className="text-muted-foreground">
                                    IPv4:
                                </span>{' '}
                                {network.ipv4 ?? '—'}
                            </div>
                            <div>
                                <span className="text-muted-foreground">
                                    Gateway:
                                </span>{' '}
                                {network.gateway ?? '—'}
                            </div>
                            <div>
                                <span className="text-muted-foreground">
                                    DNS:
                                </span>{' '}
                                {network.dnsServers.join(', ')}
                            </div>
                            <div>
                                <span className="text-muted-foreground">
                                    Search:
                                </span>{' '}
                                {network.dnsSearch.join(', ')}
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    )
}
