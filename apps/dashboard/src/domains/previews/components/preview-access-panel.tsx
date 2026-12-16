'use client'

import {
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { previewCopy } from '../copy'
import { usePreviewAccess } from '../pr-previews/hooks'
import {
    actionRefusalLabel,
    previewAccessEnforcedLabel,
    previewAccessModeLabel,
    previewAccessStatusLabel,
    previewAccessStatusTone,
} from '../pr-previews/model'

/** The protection mode and enforcement result recorded for one preview. */
export function PreviewAccessPanel({ previewId }: { previewId: string }) {
    const query = usePreviewAccess(previewId)
    const access = query.data?.access ?? null
    const refusal =
        access === null
            ? null
            : (actionRefusalLabel(access.reason) ??
              access.reason ??
              previewCopy.access.refusedFallback)

    return (
        <Panel
            title={previewCopy.access.title}
            description={previewCopy.access.description}
            padded
        >
            {query.isPending ? (
                <p className="text-muted-foreground text-sm">
                    {previewCopy.common.loading}
                </p>
            ) : query.isError && query.data === undefined ? (
                <ReadError
                    what={previewCopy.access.what}
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : access === null ? (
                <p className="text-muted-foreground text-sm">
                    {previewCopy.access.notConfigured}
                </p>
            ) : (
                <div className="space-y-4">
                    <KeyValueList
                        items={[
                            {
                                label: previewCopy.access.mode,
                                value: previewAccessModeLabel(access.mode),
                            },
                            {
                                label: previewCopy.access.status,
                                value: (
                                    <StatusMark
                                        tone={previewAccessStatusTone(
                                            access.status
                                        )}
                                        word={previewAccessStatusLabel(
                                            access.status
                                        )}
                                    />
                                ),
                            },
                            {
                                label: previewCopy.access.enforced,
                                value: previewAccessEnforcedLabel(access),
                            },
                            ...(access.authProviderRef == null
                                ? []
                                : [
                                      {
                                          label: previewCopy.access
                                              .authProvider,
                                          value: (
                                              <span className="font-mono text-xs">
                                                  {access.authProviderRef}
                                              </span>
                                          ),
                                      },
                                  ]),
                            ...(access.middlewareRef == null
                                ? []
                                : [
                                      {
                                          label: previewCopy.access.middleware,
                                          value: (
                                              <span className="font-mono text-xs">
                                                  {access.middlewareRef}
                                              </span>
                                          ),
                                      },
                                  ]),
                            ...(access.routerRef == null
                                ? []
                                : [
                                      {
                                          label: previewCopy.access.router,
                                          value: (
                                              <span className="font-mono text-xs">
                                                  {access.routerRef}
                                              </span>
                                          ),
                                      },
                                  ]),
                            {
                                label: previewCopy.access.reason,
                                value:
                                    actionRefusalLabel(access.reason) ??
                                    access.reason ??
                                    previewCopy.access.noReason,
                            },
                            {
                                label: previewCopy.access.updated,
                                value: <Time value={access.updatedAt} />,
                            },
                        ]}
                    />
                    {access.status === 'refused' ? (
                        <InlineAlert
                            tone="danger"
                            title={previewCopy.access.refusedTitle}
                        >
                            {refusal ?? previewCopy.access.refusedFallback}
                        </InlineAlert>
                    ) : access.status === 'pending' ||
                      (!access.enforced && access.mode !== 'none') ? (
                        <InlineAlert
                            tone="warn"
                            title={previewCopy.access.unavailableTitle}
                        >
                            {access.status === 'pending'
                                ? previewCopy.access.pendingBody
                                : (refusal ??
                                  previewCopy.access.refusedFallback)}
                        </InlineAlert>
                    ) : null}
                </div>
            )}
        </Panel>
    )
}
