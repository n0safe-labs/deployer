'use client'

import { useState } from 'react'

import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    AUTH_RATE_LIMIT_WINDOW_SECONDS,
    AuthRefusal,
    authFailureCopy,
    type AuthFailureCode,
} from '@/domains/identity-security/auth-errors'
import {
    useDeviceSessions,
    useRevokeDevice,
    useRevokeOtherDevices,
} from '@/domains/identity-security/hooks'
import type { DeviceRow } from '@/domains/identity-security/sessions'
import { describeUserAgent } from '@/domains/settings/format'
import { useT } from '@/i18n/provider'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'

interface RevokeFailure {
    code: AuthFailureCode
    action: 'one' | 'others'
}

/**
 * Signed-in devices for this account, read from the auth store (`listSessions`). Available to
 * every signed-in operator: revoking your own sessions needs no `settings:read`.
 *
 * No polling: the list refreshes when a mutation invalidates it, and the operator can retry a
 * failed read in place. A refused revoke is a typed failure above the table, never a toast.
 */
export function DevicesPanel() {
    const t = useT()
    const { query, rows, others } = useDeviceSessions()
    const revoke = useRevokeDevice()
    const revokeOthers = useRevokeOtherDevices()
    const [target, setTarget] = useState<DeviceRow | null>(null)
    const [othersOpen, setOthersOpen] = useState(false)
    const [failure, setFailure] = useState<RevokeFailure | null>(null)

    const deviceName = (row: DeviceRow): string =>
        row.userAgent
            ? describeUserAgent(row.userAgent)
            : t('settings.auth.devices.unknownDevice')

    const failureCopy = failure === null ? null : authFailureCopy(failure.code)
    const failureParams = {
        seconds: AUTH_RATE_LIMIT_WINDOW_SECONDS,
        min: PASSWORD_MIN,
        max: PASSWORD_MAX,
    }

    const columns: DataTableColumn<DeviceRow>[] = [
        {
            id: 'device',
            header: t('settings.auth.devices.device'),
            primary: true,
            cell: (row) => (
                <span className="flex flex-wrap items-center gap-2">
                    <span>{deviceName(row)}</span>
                    {row.current ? (
                        <Badge>{t('settings.auth.devices.thisDevice')}</Badge>
                    ) : null}
                </span>
            ),
        },
        {
            id: 'address',
            header: t('settings.auth.devices.address'),
            cell: (row) =>
                row.ipAddress ?? t('settings.auth.devices.notReported'),
        },
        {
            id: 'signedIn',
            header: t('settings.auth.devices.signedIn'),
            cell: (row) => <Time value={row.createdAt} />,
        },
        {
            id: 'lastUsed',
            header: t('settings.auth.devices.lastUsed'),
            cell: (row) => <Time value={row.lastUsedAt} />,
        },
        {
            id: 'expires',
            header: t('settings.auth.devices.expires'),
            cell: (row) => <Time value={row.expiresAt} />,
        },
    ]

    const actionPending = revoke.isPending || revokeOthers.isPending

    return (
        <Panel
            title={t('settings.auth.devices.title')}
            description={t('settings.auth.devices.description')}
            actions={
                <Button
                    variant="secondary"
                    size="sm"
                    disabled={others.length === 0 || actionPending}
                    onClick={() => {
                        setOthersOpen(true)
                    }}
                >
                    {t('settings.auth.devices.signOutOthers')}
                </Button>
            }
        >
            {failure !== null && failureCopy !== null ? (
                <div className="px-4 pt-4">
                    <InlineAlert
                        tone="danger"
                        title={t('settings.auth.devices.refusedTitle')}
                    >
                        <p>
                            {t(
                                failure.action === 'one'
                                    ? 'settings.auth.devices.refusedOne'
                                    : 'settings.auth.devices.refusedOthers'
                            )}
                        </p>
                        <p>{t(failureCopy.explanationKey, failureParams)}</p>
                        <p>{t(failureCopy.nextStepKey, failureParams)}</p>
                    </InlineAlert>
                </div>
            ) : null}

            <DataTable
                caption={t('settings.auth.devices.title')}
                rows={rows}
                getRowId={(row) => row.id}
                columns={columns}
                loading={query.isPending}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what={t('settings.auth.devices.title')}
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title={t('settings.auth.devices.emptyTitle')}
                        hint={t('settings.auth.devices.emptyHint')}
                    />
                }
                rowActions={(row) =>
                    row.current
                        ? []
                        : [
                              {
                                  label: t('settings.auth.devices.signOut'),
                                  tone: 'danger',
                                  onSelect: () => {
                                      setTarget(row)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(row) =>
                    t('settings.auth.devices.actionsFor', {
                        device: deviceName(row),
                    })
                }
                maxHeight="none"
            />

            <ConfirmDialog
                open={target !== null}
                onOpenChange={(next) => {
                    if (!next) setTarget(null)
                }}
                title={
                    target
                        ? t('settings.auth.devices.confirmOne', {
                              device: deviceName(target),
                          })
                        : ''
                }
                consequence={t('settings.auth.devices.confirmOneConsequence')}
                confirmLabel={t('settings.auth.devices.signOut')}
                pending={revoke.isPending}
                onConfirm={() => {
                    if (target === null) return undefined
                    setFailure(null)
                    revoke.mutate(target.token, {
                        onError: (error) => {
                            setFailure({
                                code:
                                    error instanceof AuthRefusal
                                        ? error.failure
                                        : 'unknown',
                                action: 'one',
                            })
                            // Close so the typed refusal is visible instead of sitting behind the dialog.
                            setTarget(null)
                        },
                        onSuccess: () => {
                            setTarget(null)
                            setFailure(null)
                        },
                    })
                    return undefined
                }}
            />

            <ConfirmDialog
                open={othersOpen}
                onOpenChange={setOthersOpen}
                title={t('settings.auth.devices.confirmOthers')}
                consequence={t(
                    'settings.auth.devices.confirmOthersConsequence',
                    { count: others.length }
                )}
                confirmLabel={t('settings.auth.devices.signOutOthers')}
                pending={revokeOthers.isPending}
                onConfirm={() => {
                    setFailure(null)
                    revokeOthers.mutate(undefined, {
                        onError: (error) => {
                            setFailure({
                                code:
                                    error instanceof AuthRefusal
                                        ? error.failure
                                        : 'unknown',
                                action: 'others',
                            })
                            setOthersOpen(false)
                        },
                        onSuccess: () => {
                            setOthersOpen(false)
                            setFailure(null)
                        },
                    })
                    return undefined
                }}
            />
        </Panel>
    )
}
