import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

interface ComposeConfig {
    serviceName: string | null
    projectName: string | null
    ports: unknown[]
    volumes: unknown[]
    dependsOn: {
        service: string
        condition: string
        required: boolean
    }[]
    rawYaml: string
}

interface DockerContainerComposeTabProps {
    composeConfig: ComposeConfig | null
    orchestrator: 'compose' | 'swarm' | 'kubernetes'
    composeRows: { key: string; value: string }[]
    showRawCompose: boolean
    onToggleShowRawCompose: () => void
}

export function DockerContainerComposeTab({
    composeConfig,
    orchestrator,
    composeRows,
    showRawCompose,
    onToggleShowRawCompose,
}: DockerContainerComposeTabProps) {
    if (!composeConfig) {
        return (
            <p className="text-muted-foreground text-sm">
                No compose configuration available.
            </p>
        )
    }

    return (
        <div className="flex min-h-0 flex-col gap-3 text-sm">
            <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded border p-3">
                    <p className="text-muted-foreground text-xs">Runtime</p>
                    <p className="mt-1 font-medium capitalize">
                        {orchestrator}
                    </p>
                </div>
                <div className="rounded border p-3">
                    <p className="text-muted-foreground text-xs">Ports</p>
                    <p className="mt-1 font-medium">
                        {composeConfig.ports.length}
                    </p>
                </div>
                <div className="rounded border p-3">
                    <p className="text-muted-foreground text-xs">Volumes</p>
                    <p className="mt-1 font-medium">
                        {composeConfig.volumes.length}
                    </p>
                </div>
            </div>

            <div className="overflow-x-auto rounded border">
                <table className="w-full text-xs">
                    <tbody>
                        {composeRows.map((row) => (
                            <tr
                                key={row.key}
                                className="border-b last:border-b-0"
                            >
                                <td className="bg-muted/30 text-muted-foreground px-3 py-2">
                                    {row.key}
                                </td>
                                <td className="px-3 py-2 font-medium break-all">
                                    {row.value}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div className="rounded border p-3">
                <p className="text-muted-foreground mb-2 text-xs">depends_on</p>
                <div className="divide-y overflow-auto rounded border">
                    {composeConfig.dependsOn.map((dep) => (
                        <div
                            key={`${dep.service}-${dep.condition}`}
                            className="grid grid-cols-[1fr_auto_auto] items-center gap-2 px-2 py-1.5 text-xs"
                        >
                            <span className="font-medium">{dep.service}</span>
                            <Badge variant="outline">{dep.condition}</Badge>
                            <Badge
                                variant={dep.required ? 'default' : 'secondary'}
                            >
                                {dep.required ? 'required' : 'optional'}
                            </Badge>
                        </div>
                    ))}
                </div>
            </div>

            <div className="flex justify-end">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onToggleShowRawCompose}
                >
                    {showRawCompose ? 'Hide raw manifest' : 'Show raw manifest'}
                </Button>
            </div>
            {showRawCompose ? (
                <pre className="bg-muted/20 min-h-0 flex-1 overflow-auto rounded border p-3 text-xs">
                    {composeConfig.rawYaml}
                </pre>
            ) : null}
        </div>
    )
}
