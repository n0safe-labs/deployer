'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type {
    DockerContainer,
    DockerContainerInspectDetail,
} from '@deployer/contracts-entities'

import { AuthDashboardDockerImages } from '@/routes'

import type { ReactNode } from 'react'

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="grid gap-1 py-1 text-sm sm:grid-cols-[minmax(0,12rem)_1fr] sm:gap-3">
            <span className="text-muted-foreground text-xs sm:text-sm">
                {label}
            </span>
            <div className="min-w-0 break-words">{children}</div>
        </div>
    )
}

function Section({
    title,
    count,
    children,
    open = false,
}: {
    title: string
    count?: number
    children: ReactNode
    open?: boolean
}) {
    return (
        <details className="border-border/60 border-b py-2" open={open}>
            <summary className="cursor-pointer text-sm font-medium">
                {title}
                {count === undefined ? null : (
                    <span className="text-muted-foreground tabular-nums">
                        {' '}
                        ({count})
                    </span>
                )}
            </summary>
            <div className="pt-2">{children}</div>
        </details>
    )
}

function Empty({ children }: { children: ReactNode }) {
    return <p className="text-muted-foreground text-sm">{children}</p>
}

/**
 * Inspect — one key/value stack with eight sections: Environment, Mounts,
 * Network, Labels, Config, Compose, Layers and Security. Labels are the real
 * Docker/Compose labels, not the entity ids the deleted modal showed.
 */
export function ContainerInspectTab({
    detail,
    inspectDetail,
    inspectLoading,
    inspectError,
    onRetry,
}: {
    detail: DockerContainer
    inspectDetail: DockerContainerInspectDetail | null
    inspectLoading: boolean
    inspectError: unknown
    onRetry: () => void
}) {
    if (inspectLoading && !inspectDetail)
        return (
            <p className="text-muted-foreground text-sm">
                Reading the inspect record…
            </p>
        )

    if (!inspectDetail)
        return (
            <div className="space-y-2 text-sm" role="alert">
                <p>The inspect record could not be read.</p>
                <p className="text-muted-foreground">
                    {inspectError instanceof Error
                        ? inspectError.message
                        : 'The Docker engine did not answer.'}
                </p>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onRetry}
                >
                    Try again
                </Button>
            </div>
        )

    const compose = inspectDetail.composeConfig
    const labels = compose ? Object.entries(compose.labels) : []

    return (
        <div>
            <Section
                title="Environment"
                count={inspectDetail.environment.length}
            >
                {inspectDetail.environment.length === 0 ? (
                    <Empty>No environment variables are set.</Empty>
                ) : (
                    inspectDetail.environment.map((entry) => (
                        <Row key={entry.key} label={entry.key}>
                            <span className="font-mono text-xs break-all">
                                {entry.masked ? 'hidden (secret)' : entry.value}
                            </span>
                            <span className="text-muted-foreground">
                                {' '}
                                · from {entry.source}
                            </span>
                        </Row>
                    ))
                )}
            </Section>

            <Section title="Mounts" count={inspectDetail.mounts.length}>
                {inspectDetail.mounts.length === 0 ? (
                    <Empty>Nothing is mounted into this container.</Empty>
                ) : (
                    inspectDetail.mounts.map((mount) => (
                        <Row
                            key={`${mount.type}:${mount.target}`}
                            label={mount.target}
                        >
                            <span className="font-mono text-xs break-all">
                                {mount.source}
                            </span>
                            <span className="text-muted-foreground">
                                {' '}
                                · {mount.type}
                                {mount.readOnly ? ' · read-only' : ''}
                            </span>
                        </Row>
                    ))
                )}
            </Section>

            <Section
                title="Network"
                count={inspectDetail.networkConfig.length}
            >
                {inspectDetail.networkConfig.length === 0 ? (
                    <Empty>This container is not attached to a network.</Empty>
                ) : (
                    inspectDetail.networkConfig.map((network) => (
                        <Row key={network.networkId} label={network.name}>
                            <span className="font-mono text-xs">
                                {network.ipv4 ?? 'no IPv4 address'}
                            </span>
                            <span className="text-muted-foreground">
                                {' '}
                                · {network.driver}
                                {network.gateway
                                    ? ` · gateway ${network.gateway}`
                                    : ''}
                            </span>
                        </Row>
                    ))
                )}
                {inspectDetail.portMappings.map((port) => (
                    <Row
                        key={`${port.protocol}:${String(port.containerPort)}`}
                        label={`${String(port.containerPort)}/${port.protocol}`}
                    >
                        <span className="font-mono text-xs">
                            {port.hostPort === null
                                ? 'not published'
                                : `${port.hostIp}:${String(port.hostPort)}`}
                        </span>
                    </Row>
                ))}
            </Section>

            <Section title="Labels" count={labels.length} open>
                {labels.length === 0 ? (
                    <Empty>
                        No Docker labels. A container started by Compose carries
                        its project and service labels here.
                    </Empty>
                ) : (
                    labels.map(([key, value]) => (
                        <Row key={key} label={key}>
                            <span className="font-mono text-xs break-all">
                                {value}
                            </span>
                        </Row>
                    ))
                )}
            </Section>

            <Section title="Config">
                <Row label="Restart policy">
                    {inspectDetail.runtimeConfig.restartPolicy}
                </Row>
                <Row label="User">
                    {inspectDetail.runtimeConfig.user ?? 'image default'}
                </Row>
                <Row label="Working directory">
                    {inspectDetail.runtimeConfig.workingDir ?? 'image default'}
                </Row>
                <Row label="Entrypoint">
                    <span className="font-mono text-xs break-all">
                        {inspectDetail.runtimeConfig.entrypoint.join(' ') ||
                            'image default'}
                    </span>
                </Row>
                <Row label="Command">
                    <span className="font-mono text-xs break-all">
                        {inspectDetail.runtimeConfig.command.join(' ') ||
                            'image default'}
                    </span>
                </Row>
                <Row label="Network mode">
                    {inspectDetail.runtimeConfig.networkMode ?? '—'}
                </Row>
                <Row label="Healthcheck">
                    {inspectDetail.runtimeConfig.healthcheckCommand ?? 'none'}
                </Row>
            </Section>

            <Section title="Compose">
                {compose === null ? (
                    <Empty>
                        This container was not started by Compose, so there is
                        no compose configuration to show.
                    </Empty>
                ) : (
                    <>
                        <Row label="Project">
                            {compose.projectName ?? '—'}
                        </Row>
                        <Row label="Service">{compose.serviceName ?? '—'}</Row>
                        <Row label="File">
                            <span className="font-mono text-xs break-all">
                                {compose.composeFilePath ?? '—'}
                            </span>
                        </Row>
                        <Row label="Profiles">
                            {compose.profiles.join(', ') || 'none'}
                        </Row>
                        <Row label="Depends on">
                            {compose.dependsOn
                                .map((dependency) => dependency.service)
                                .join(', ') || 'nothing'}
                        </Row>
                        <Row label="Raw file">
                            <pre className="max-h-64 overflow-auto font-mono text-xs whitespace-pre-wrap">
                                {compose.rawYaml}
                            </pre>
                        </Row>
                    </>
                )}
            </Section>

            <Section title="Layers" count={inspectDetail.layers.length}>
                {inspectDetail.layers.length === 0 ? (
                    <Empty>The image layers were not reported.</Empty>
                ) : (
                    inspectDetail.layers.map((layer) => (
                        <Row key={layer.id} label={layer.instruction}>
                            <span className="font-mono text-xs">
                                {layer.id.slice(0, 12)}
                            </span>
                            <span className="text-muted-foreground">
                                {' '}
                                · {layer.size}
                            </span>
                        </Row>
                    ))
                )}
            </Section>

            <Section title="Security" open>
                <Row label="Privileged">
                    {inspectDetail.runtimeConfig.privileged ? 'yes' : 'no'}
                </Row>
                <Row label="Read-only root filesystem">
                    {inspectDetail.runtimeConfig.readOnlyRootFs ? 'yes' : 'no'}
                </Row>
                <Row label="OOM killer disabled">
                    {inspectDetail.runtimeConfig.oomKillDisable ? 'yes' : 'no'}
                </Row>
                <Row label="IPC mode">
                    {inspectDetail.runtimeConfig.ipcMode ?? 'private'}
                </Row>
                <Row label="PID mode">
                    {inspectDetail.runtimeConfig.pidMode ?? 'private'}
                </Row>
                <Row label="Vulnerabilities">
                    The image scan lives on the{' '}
                    <AuthDashboardDockerImages.Link className="underline underline-offset-4">
                        Images page
                    </AuthDashboardDockerImages.Link>
                    , where the scanned image is the object.
                </Row>
                <Row label="Container">{detail.id}</Row>
            </Section>
        </div>
    )
}
