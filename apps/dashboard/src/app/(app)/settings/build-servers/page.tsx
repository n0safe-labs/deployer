'use client'

import {
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'
import {
    useBuildServer,
    useBuildServerStatus,
    useTestBuildServer,
} from '@/domains/build-servers/hooks'
import { useRegistries } from '@/domains/registries/hooks'

import { BuildServerForm } from './_components/build-server-form'
import { BuildServerStatusPanel } from './_components/build-server-status'

/**
 * Settings → Build server.
 *
 * One remote Docker daemon can build `dockerfile`, `static` and generated-
 * Dockerfile images; the image is pushed to the configured registry and the
 * runtime deploys its digest. The form is a whole-document save, and the status
 * probe runs when this page opens (never on a poll).
 *
 * Reads are available to everyone; every write and the live test need a
 * platform operator. The capability mirrors the roles the BFF accepts; the
 * server stays the authority.
 */
export default function BuildServerPage() {
    const canOperate = useCan('registry:write')
    const config = useBuildServer()
    const status = useBuildServerStatus()
    const registries = useRegistries()
    const test = useTestBuildServer()
    const view = config.data

    return (
        <PageFrame>
            <PageHeader
                title="Build server"
                description="Build Dockerfile, static and custom-command images on a remote Docker daemon, then deploy the pushed digest as usual."
            />

            {canOperate ? null : (
                <InlineAlert title="Read-only for your role">
                    Saving this configuration and testing the connection are
                    platform-operator actions. You can read the saved server and
                    its last status.
                </InlineAlert>
            )}

            {config.isError && view === undefined ? (
                <ReadError
                    what="the build-server configuration"
                    onRetry={() => void config.refetch()}
                />
            ) : config.isPending && view === undefined ? (
                <SkeletonRows rows={5} />
            ) : view === undefined ? null : (
                <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                    <Panel
                        title="Remote Docker daemon"
                        description="The TLS material is sealed at rest and is never returned by the API."
                        padded
                    >
                        <BuildServerForm
                            key={view.updatedAt ?? 'unconfigured'}
                            view={view}
                            readOnly={!canOperate}
                        />
                    </Panel>
                    <BuildServerStatusPanel
                        status={status.data}
                        testResult={test.data}
                        testing={test.isPending}
                        canOperate={canOperate}
                        registries={registries.data?.registries ?? null}
                        registryReadDenied={
                            registries.isError && !registries.data
                        }
                        error={status.isError}
                        onRetry={() => void status.refetch()}
                        onTest={() => {
                            test.mutate({})
                        }}
                    />
                </div>
            )}
        </PageFrame>
    )
}
