'use client'

import { useState } from 'react'

import {
    Bytes,
    Button,
    ConfirmDialog,
    errorMessage,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
    type KeyValueItem,
} from '@deployer/ui/dashboard'

import {
    EMBEDDED_REGISTRY_PHASE,
    embeddedDaemonTrustMark,
} from '../models/embedded-model'
import {
    useDisableEmbeddedRegistry,
    useEmbeddedRegistry,
    useEnableEmbeddedRegistry,
    useRotateEmbeddedRegistry,
    useTestEmbeddedRegistry,
} from '../hooks'

/**
 * FEAT-043 — the optional registry the platform runs for its own nodes.
 *
 * The panel reads the runtime's status as-is: phase, URLs, volume, service tasks, storage and
 * daemon trust. It never renders a password because the API never returns one. Enable, disable,
 * rotate and test are the only actions; disable and rotate are confirmed.
 */
export function EmbeddedRegistryPanel() {
    const query = useEmbeddedRegistry()
    const enable = useEnableEmbeddedRegistry()
    const disable = useDisableEmbeddedRegistry()
    const rotate = useRotateEmbeddedRegistry()
    const test = useTestEmbeddedRegistry()
    const [disabling, setDisabling] = useState(false)
    const [rotating, setRotating] = useState(false)

    const data = query.data
    const phase =
        data === undefined ? null : EMBEDDED_REGISTRY_PHASE[data.phase]
    const trust =
        data === undefined
            ? null
            : embeddedDaemonTrustMark(data.daemonTrust.trusted)

    const canEnable = data !== undefined && data.supported && !data.enabled
    const canDisable = data !== undefined && data.supported && data.enabled
    const canRotate = data !== undefined && data.supported && data.configured
    const canTest =
        data !== undefined && data.supported && data.configured && data.enabled

    const items: KeyValueItem[] =
        data === undefined
            ? []
            : [
                  {
                      label: 'Mesh URL',
                      value:
                          data.url ??
                          (data.configured
                              ? 'Not available on this engine'
                              : 'Not configured'),
                      mono: data.url !== null,
                  },
                  {
                      label: 'Pull URL',
                      value:
                          data.pullUrl ??
                          (data.configured
                              ? 'Not available on this engine'
                              : 'Not configured'),
                      mono: data.pullUrl !== null,
                  },
                  {
                      label: 'Volume',
                      value: data.volumeName,
                      mono: true,
                  },
                  {
                      label: 'Image',
                      value: data.image,
                      mono: true,
                  },
                  {
                      label: 'Username',
                      value: data.username ?? 'Not generated yet',
                      mono: data.username !== null,
                  },
                  {
                      label: 'Healthy',
                      value: (
                          <StatusMark
                              tone={data.healthy ? 'live' : 'idle'}
                              word={data.healthy ? 'Healthy' : 'Not healthy'}
                          />
                      ),
                  },
                  {
                      label: 'Running',
                      value: (
                          <StatusMark
                              tone={data.running ? 'live' : 'idle'}
                              word={data.running ? 'Running' : 'Not running'}
                          />
                      ),
                  },
                  {
                      label: 'Storage used',
                      value:
                          data.storage.usedBytes === null ? (
                              (data.storage.reason ?? 'Not measured')
                          ) : (
                              <Bytes value={data.storage.usedBytes} />
                          ),
                  },
                  {
                      label: 'Service tasks',
                      value:
                          data.service === null
                              ? 'No service created'
                              : `${String(data.service.runningTasks)} of ${String(data.service.desiredTasks)} running`,
                  },
                  {
                      label: "This console node's daemon trust",
                      value:
                          trust === null ? null : (
                              <span className="flex flex-wrap items-center gap-2">
                                  <StatusMark {...trust} />
                                  <span className="font-mono text-xs">
                                      {data.daemonTrust.host}
                                  </span>
                              </span>
                          ),
                  },
                  {
                      label: 'Checked',
                      value: <Time value={data.checkedAt} />,
                  },
              ]

    const daemonReason =
        data !== undefined &&
        data.daemonTrust.trusted !== true &&
        data.daemonTrust.reason !== null
            ? data.daemonTrust.reason
            : null

    const otherWarnings =
        data === undefined
            ? []
            : data.warnings.filter(
                  (warning) =>
                      warning !== data.daemonTrust.reason &&
                      warning !== data.storage.reason
              )

    return (
        <Panel
            title="Embedded registry"
            description="An OCI registry this platform can run for its own nodes. The generated password is sealed and never shown."
            meta={phase === null ? undefined : <StatusMark {...phase} />}
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    {canEnable ? (
                        <Button
                            variant="secondary"
                            loading={enable.pending}
                            onClick={() => {
                                test.reset()
                                enable.mutate()
                            }}
                        >
                            Enable
                        </Button>
                    ) : null}
                    {canDisable ? (
                        <Button
                            variant="secondary"
                            loading={disable.pending}
                            onClick={() => {
                                enable.reset()
                                test.reset()
                                setDisabling(true)
                            }}
                        >
                            Disable
                        </Button>
                    ) : null}
                    {canRotate ? (
                        <Button
                            variant="secondary"
                            loading={rotate.pending}
                            onClick={() => {
                                enable.reset()
                                test.reset()
                                setRotating(true)
                            }}
                        >
                            Rotate credential
                        </Button>
                    ) : null}
                    {canTest ? (
                        <Button
                            variant="quiet"
                            loading={test.pending}
                            onClick={() => {
                                test.mutate()
                            }}
                        >
                            Test connection
                        </Button>
                    ) : null}
                </div>
            }
            padded
        >
            {query.isError && data === undefined ? (
                <ReadError
                    what="the embedded registry"
                    onRetry={() => void query.refetch()}
                />
            ) : query.isPending && data === undefined ? (
                <SkeletonRows rows={5} />
            ) : data === undefined ? null : (
                <div className="space-y-4">
                    {query.isError ? (
                        <InlineAlert
                            tone="warn"
                            title="The embedded registry status could not be refreshed"
                            action={
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => void query.refetch()}
                                >
                                    Try again
                                </Button>
                            }
                        >
                            Showing the last successful read.
                        </InlineAlert>
                    ) : null}

                    {data.phase === 'unsupported' ? (
                        <InlineAlert
                            tone="warn"
                            title="This engine cannot run the embedded registry"
                        >
                            {data.reason ??
                                'It needs an active Swarm manager. The platform does not fall back to a host-local container.'}
                        </InlineAlert>
                    ) : data.phase === 'disabled' ? (
                        <InlineAlert
                            tone="info"
                            title={
                                data.configured
                                    ? 'The embedded registry is configured but disabled'
                                    : 'The embedded registry is not configured'
                            }
                        >
                            {data.reason ??
                                'Enable it to deploy the registry service. The credential and its volume are kept across disabling.'}
                        </InlineAlert>
                    ) : data.phase === 'enabled' ? (
                        <InlineAlert
                            tone="info"
                            title="The embedded registry is starting"
                        >
                            {data.reason ??
                                'The service is enabled and converging. Image pulls work once a task is running.'}
                        </InlineAlert>
                    ) : data.phase === 'degraded' ? (
                        <InlineAlert
                            tone="warn"
                            title="The embedded registry is running but pulls cannot work"
                        >
                            {data.reason ??
                                'The registry task is running, but the Docker daemon does not trust its pull address.'}
                        </InlineAlert>
                    ) : null}

                    {data.daemonTrust.trusted === false ? (
                        <InlineAlert
                            tone="warn"
                            title={`This console node's Docker daemon does not trust ${data.daemonTrust.host}`}
                        >
                            {daemonReason ??
                                `Add the pull address to the daemon's insecure-registries on every node.`}
                        </InlineAlert>
                    ) : data.daemonTrust.trusted === null ? (
                        <InlineAlert
                            tone="info"
                            title="This console node's Docker daemon did not report its registry trust"
                        >
                            {daemonReason ??
                                'The platform could not confirm which pull addresses the daemon accepts. Add the pull address to its insecure-registries if pulls fail.'}
                        </InlineAlert>
                    ) : null}

                    {otherWarnings.length === 0 ? null : (
                        <InlineAlert
                            tone="warn"
                            title="Warnings from the registry"
                        >
                            <ul className="list-disc space-y-1 pl-4">
                                {otherWarnings.map((warning, index) => (
                                    <li key={`${String(index)}:${warning}`}>
                                        {warning}
                                    </li>
                                ))}
                            </ul>
                        </InlineAlert>
                    )}

                    <KeyValueList items={items} />

                    {test.data === undefined ? null : (
                        <InlineAlert
                            tone={test.data.reachable ? 'info' : 'warn'}
                            title={
                                test.data.reachable
                                    ? 'The registry answered'
                                    : 'The registry did not answer'
                            }
                        >
                            {test.data.detail ??
                                (test.data.status === null
                                    ? 'No HTTP status was reported.'
                                    : `HTTP ${String(test.data.status)}.`)}{' '}
                            Checked <Time value={test.data.checkedAt} />.
                        </InlineAlert>
                    )}

                    {test.error === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title="The connection test could not run"
                        >
                            {errorMessage(test.error)}
                        </InlineAlert>
                    )}

                    {enable.error === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title="The embedded registry was not enabled"
                        >
                            {errorMessage(enable.error)}
                        </InlineAlert>
                    )}
                </div>
            )}

            <ConfirmDialog
                open={disabling}
                onOpenChange={setDisabling}
                title="Disable the embedded registry?"
                consequence="The registry service is scaled to zero. Its credential and volume are kept, so enabling it again reuses the images already pushed. Services that pull images from it cannot start while it is stopped."
                confirmLabel="Disable registry"
                destructive
                pending={disable.pending}
                onConfirm={() => disable.mutateAsync()}
            />

            <ConfirmDialog
                open={rotating}
                onOpenChange={setRotating}
                title="Rotate the embedded registry credential?"
                consequence="A new password is generated and sealed, and the registry service rolls onto it. Images already pushed stay in the volume and keep working. The old password stops working for new pulls, and the new one is never shown."
                confirmLabel="Rotate credential"
                destructive
                pending={rotate.pending}
                onConfirm={() => rotate.mutateAsync()}
            />
        </Panel>
    )
}
