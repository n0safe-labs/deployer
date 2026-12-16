'use client'

import {
    Panel,
    ReadError,
    Select,
    SkeletonRows,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    canEditScimGroupRole,
    fromScimRoleSelectValue,
    SCIM_GROUPS_COPY,
    SCIM_NO_ROLE_VALUE,
    SCIM_ORGANIZATION_ROLE_OPTIONS,
    scimGroupDisplayMeta,
    scimGroupExternalIdSuffix,
    scimGroupRoleLabel,
    toScimRoleSelectValue,
} from '@/domains/identity-sso/models/scim-groups-model'
import {
    useScimGroups,
    useSetScimGroupRole,
} from '@/domains/identity-sso/hooks'

/**
 * SCIM groups and the role each one grants (`SEC-081`).
 *
 * Organization-scoped groups map onto the organization role ladder; legacy platform-scoped groups keep a platform role.
 */
export function ScimGroupsPanel() {
    const groups = useScimGroups()
    const setRole = useSetScimGroupRole()
    const items = groups.data?.items ?? []

    return (
        <Panel
            title={SCIM_GROUPS_COPY.panelTitle}
            description={SCIM_GROUPS_COPY.panelDescription}
            padded
        >
            <div className="space-y-4">
                {groups.isError && groups.data === undefined ? (
                    <ReadError
                        what={SCIM_GROUPS_COPY.readWhat}
                        onRetry={() => void groups.refetch()}
                    />
                ) : groups.isPending && groups.data === undefined ? (
                    <SkeletonRows rows={3} />
                ) : items.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        {SCIM_GROUPS_COPY.empty}
                    </p>
                ) : (
                    <ul className="divide-y">
                        {items.map((group) => (
                            <li
                                key={group.id}
                                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                            >
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="font-medium">
                                            {group.displayName}
                                        </span>
                                        {group.role === null ? (
                                            <StatusMark
                                                tone="idle"
                                                word={SCIM_GROUPS_COPY.noRole}
                                            />
                                        ) : null}
                                    </div>
                                    <p className="text-muted-foreground text-xs">
                                        {scimGroupDisplayMeta(group)}
                                        {scimGroupExternalIdSuffix(
                                            group.externalId
                                        )}
                                    </p>
                                </div>
                                {canEditScimGroupRole(group) ? (
                                    <div className="w-40">
                                        <Select
                                            aria-label={SCIM_GROUPS_COPY.roleFor(
                                                group.displayName
                                            )}
                                            value={toScimRoleSelectValue(
                                                group.role
                                            )}
                                            disabled={setRole.isPending}
                                            onValueChange={(value) => {
                                                setRole.mutate({
                                                    id: group.id,
                                                    role: fromScimRoleSelectValue(
                                                        value
                                                    ),
                                                })
                                            }}
                                            options={[
                                                {
                                                    value: SCIM_NO_ROLE_VALUE,
                                                    label: SCIM_GROUPS_COPY.noRole,
                                                },
                                                ...SCIM_ORGANIZATION_ROLE_OPTIONS,
                                            ]}
                                        />
                                    </div>
                                ) : (
                                    <span className="text-muted-foreground font-mono text-xs uppercase">
                                        {scimGroupRoleLabel(group.role)}
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Panel>
    )
}
