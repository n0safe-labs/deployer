'use client'

import {
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import {
    useBuildServer,
    useBuildServerStatus,
    useTestBuildServer,
} from '@/domains/build-servers/hooks'

import { BuildServerForm } from './_components/build-server-form'
import { BuildServerStatusPanel } from './_components/build-server-status'

/**
 * Settings → Build servers.
 *
 * One remote Docker daemon can build `dockerfile`, `static` and generated-
 * Dockerfile images; the image is pushed to the configured registry and the
 * runtime deploys its digest. The form is a whole-document save, and the status
 * probe runs when this page opens (never on a poll).
 */
export default function BuildServersPage() {
    const config = useBuildServer()
    const status = useBuildServerStatus()
    const test = useTestBuildServer()
    const view = config.data

    return (
        <PageFrame>
            <PageHeader
                title="Build servers"
                description="Build Dockerfile, static and custom-command images on a remote Docker daemon, then deploy the pushed digest as usual."
            />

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
                        />
                    </Panel>
                    <BuildServerStatusPanel
                        status={status.data}
                        testResult={test.data}
                        testing={test.isPending}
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
