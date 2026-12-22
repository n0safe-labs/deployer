'use client'

import { useState } from 'react'

import type {
    AccessDecision,
    AccessRole,
    AccessRoleScopeOption,
    AccessRoleViolation,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useDecisionLog,
    useEffectiveExplain,
    useSimulateAccess,
} from '@/domains/access/hooks'
import {
    optionsForScope,
    roleScopeLabel,
    ROLE_SCOPES,
    scopeNeedsResource,
    type RoleScope,
} from '@/domains/access/models/role-model'
import { CONDITION_COPY } from '@/domains/access/models/condition-copy'
import { LIVE_VERDICT_COPY } from '@/domains/access/models/live-verdict-copy'
import {
    conditionRefusalLabel,
    effectiveRows,
    explainSummary,
    grantConditionParams,
    GRANT_CONDITION_HINT,
    GRANT_CONDITION_LABEL,
    liveViolations,
    localDateTimeToIso,
    simulationSummary,
    unattributedSourceLabel,
    violationLabel,
    violationSummary,
    violationTone,
    type GrantConditionKind,
} from '@/domains/access/models/template-model'

type ChangeKind = 'grant' | 'revoke'
type ConditionKind = 'none' | GrantConditionKind

interface UnattributedEntry {
    source: string
    detail: string
    permissions: readonly string[]
}

function permissionsOf(text: string): string[] {
    return [
        ...new Set(
            text
                .split(/[,\n]/)
                .map((entry) => entry.trim())
                .filter((entry) => entry.length >= 3)
        ),
    ].sort()
}

function sourceLabel(row: {
    source: string | null
    role: string | null
}): string {
    if (row.source === null) return 'No grant matched'
    return row.role === null ? row.source : `${row.source} · ${row.role}`
}

function UnattributedAlert({
    entries,
    context,
}: {
    entries: readonly UnattributedEntry[]
    context: 'explain' | 'simulate'
}) {
    return (
        <InlineAlert tone="warn" title="Not attributed">
            <ul className="list-disc space-y-1 pl-5">
                {entries.map((entry, index) => (
                    <li
                        key={`${entry.source}-${entry.detail}-${String(index)}`}
                    >
                        <span className="font-medium">
                            {unattributedSourceLabel(entry.source, context)}
                        </span>
                        {`: ${entry.detail}`}
                        {entry.permissions.length === 0 ? null : (
                            <span className="block font-mono text-xs">
                                {entry.permissions.join(', ')}
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </InlineAlert>
    )
}

function decisionMark(row: { allowed: boolean }) {
    return row.allowed ? (
        <StatusMark tone="live" word="Allowed" />
    ) : (
        <StatusMark tone="fault" word="Denied" />
    )
}

function ViolationAlert({
    violations,
}: {
    violations: readonly AccessRoleViolation[]
}) {
    if (violations.length === 0) return null
    return (
        <InlineAlert tone="warn" title={LIVE_VERDICT_COPY.alertTitle}>
            <p>{LIVE_VERDICT_COPY.alertHint}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
                {violations.map((violation, index) => (
                    <li
                        key={`${violation.code}-${violation.permission ?? ''}-${violation.grantId ?? ''}-${String(index)}`}
                    >
                        <span className="inline-flex flex-wrap items-center gap-2">
                            <StatusMark
                                tone={violationTone(violation.code)}
                                word={violationLabel(violation.code)}
                            />
                            <span className="text-muted-foreground text-xs">
                                {violationSummary(violation)}
                            </span>
                        </span>
                    </li>
                ))}
            </ul>
        </InlineAlert>
    )
}

/**
 * The effective-access and simulation preview for one person.
 *
 * Every verdict comes from identity: `effectiveExplain` is the same merge the gate uses, and
 * `simulate` answers `applied: false` because it writes nothing. This panel states that in words
 * beside the form so an operator can never mistake a proposal for a saved grant. Conditions the
 * server could not evaluate are shown with their summary, never guessed.
 */
export function AccessPreviewPanel({
    subjects,
    roles,
    scopeOptions,
}: {
    /** People already named by the assignment table; free text is still accepted. */
    subjects: readonly { id: string; label: string }[]
    roles: readonly AccessRole[]
    scopeOptions: readonly AccessRoleScopeOption[]
}) {
    const [subjectId, setSubjectId] = useState('')
    const [scope, setScope] = useState<RoleScope>('global')
    const [scopeId, setScopeId] = useState('')
    const [permission, setPermission] = useState('')
    const [requestIp, setRequestIp] = useState('')
    const [requestEnvironmentKind, setRequestEnvironmentKind] = useState('')

    const [kind, setKind] = useState<ChangeKind>('grant')
    const [roleId, setRoleId] = useState('')
    const [permissionsText, setPermissionsText] = useState('')
    const [effect, setEffect] = useState<'allow' | 'deny'>('allow')
    const [expiresAt, setExpiresAt] = useState('')
    const [conditionKind, setConditionKind] = useState<ConditionKind>('none')
    const [ownerId, setOwnerId] = useState('')
    const [environmentKind, setEnvironmentKind] = useState('')
    const [notBefore, setNotBefore] = useState('')
    const [notAfter, setNotAfter] = useState('')
    const [ip, setIp] = useState('')
    const [cidr, setCidr] = useState('')
    const [ipFrom, setIpFrom] = useState('')
    const [ipTo, setIpTo] = useState('')
    const [weekdays, setWeekdays] = useState<number[]>([])

    const explain = useEffectiveExplain({
        subjectId,
        scope,
        scopeId,
        permission,
        requestIp,
        requestEnvironmentKind,
    })
    const simulate = useSimulateAccess()
    const decisions = useDecisionLog(20)

    const data = explain.data
    const rows = data === undefined ? [] : effectiveRows(data)
    const verdictViolations = data === undefined ? [] : liveViolations(data)
    const resourceOptions = optionsForScope(scope, scopeOptions)
    const needsResource = scopeNeedsResource(scope)

    const permissions = permissionsOf(permissionsText)
    const expiry = localDateTimeToIso(expiresAt)
    const expiryInvalid = expiresAt.trim() !== '' && expiry === null
    const conditionParams =
        conditionKind === 'none'
            ? {}
            : grantConditionParams(conditionKind, {
                  ownerId,
                  environmentKind,
                  notBefore,
                  notAfter,
                  ip,
                  cidr,
                  ipFrom,
                  ipTo,
                  weekdays,
              })
    const simulation = simulate.data
    const summary =
        simulation === undefined ? null : simulationSummary(simulation)
    const simulatedViolations =
        simulation === undefined ? [] : liveViolations(simulation)

    const submit = () => {
        simulate.mutate({
            subjectId: subjectId.trim(),
            scope,
            ...(needsResource && scopeId.trim() !== ''
                ? { scopeId: scopeId.trim() }
                : {}),
            ...(requestIp.trim() === '' ? {} : { requestIp: requestIp.trim() }),
            ...(requestEnvironmentKind.trim() === ''
                ? {}
                : { requestEnvironmentKind: requestEnvironmentKind.trim() }),
            change: {
                kind,
                roleId: roleId === '' ? null : roleId,
                // Identity requires exactly one of roleId / permissions: a role grant carries
                // the role's capabilities, so the direct list is empty by construction.
                permissions: roleId === '' ? permissions : [],
                effect,
                expiresAt: expiry,
                condition:
                    conditionKind === 'none'
                        ? null
                        : { kind: conditionKind, params: conditionParams },
            },
        })
    }

    const decisionRows: AccessDecision[] = decisions.data?.items ?? []
    // A role change targets a stored custom role; a system role is an account's platform role,
    // not a grant, so it is not offered here.
    const assignableRoles = roles.filter((role) => !role.isSystem)

    return (
        <section className="space-y-6">
            <Panel
                title="Effective access"
                description="The permissions a person actually holds at one scope, with the grant that produced each verdict. Preview only: reading this changes nothing."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Person"
                        hint="Pick someone from the assignments, or type an account id."
                    >
                        <div className="space-y-2">
                            {subjects.length > 0 ? (
                                <Select
                                    aria-label="Person from the assignments"
                                    value={
                                        subjects.some(
                                            (subject) =>
                                                subject.id === subjectId
                                        )
                                            ? subjectId
                                            : ''
                                    }
                                    onValueChange={setSubjectId}
                                    placeholder="Choose a person"
                                    options={subjects.map((subject) => ({
                                        value: subject.id,
                                        label: subject.label,
                                    }))}
                                />
                            ) : null}
                            <TextInput
                                value={subjectId}
                                onChange={(event) => {
                                    setSubjectId(event.target.value)
                                }}
                                mono
                                autoComplete="off"
                                placeholder="account id"
                            />
                        </div>
                    </Field>
                    <Field
                        label="Permission"
                        optional
                        hint="Explain one permission, or leave blank for the whole set."
                    >
                        <TextInput
                            value={permission}
                            onChange={(event) => {
                                setPermission(event.target.value)
                            }}
                            mono
                            autoComplete="off"
                            placeholder="service:deploy"
                        />
                    </Field>
                    <Field
                        label="Request IP"
                        optional
                        hint="Request fact used to evaluate IP conditions. If left blank, a condition needing it is refused, never allowed optimistically."
                    >
                        <TextInput
                            value={requestIp}
                            onChange={(event) => {
                                setRequestIp(event.target.value)
                            }}
                            mono
                            autoComplete="off"
                            placeholder="203.0.113.7"
                        />
                    </Field>
                    <Field
                        label="Environment kind"
                        optional
                        hint="Request fact used to evaluate environment conditions, such as staging or production. If left blank, a condition needing it is refused, never allowed optimistically."
                    >
                        <TextInput
                            value={requestEnvironmentKind}
                            onChange={(event) => {
                                setRequestEnvironmentKind(event.target.value)
                            }}
                            mono
                            autoComplete="off"
                            placeholder="production"
                        />
                    </Field>
                    <Field label="Scope" required>
                        <Select
                            aria-label="Scope"
                            value={scope}
                            onValueChange={(value) => {
                                if (
                                    value === 'global' ||
                                    value === 'project' ||
                                    value === 'environment' ||
                                    value === 'node'
                                ) {
                                    setScope(value)
                                    setScopeId('')
                                }
                            }}
                            options={ROLE_SCOPES.map((value) => ({
                                value,
                                label: roleScopeLabel(value),
                            }))}
                        />
                    </Field>
                    {needsResource ? (
                        <Field
                            label={`${roleScopeLabel(scope)} resource`}
                            hint={
                                resourceOptions.length === 0
                                    ? `No ${roleScopeLabel(scope).toLowerCase()} was read; type its id.`
                                    : 'The grant is evaluated at this resource.'
                            }
                        >
                            {resourceOptions.length > 0 ? (
                                <Select
                                    aria-label={`${roleScopeLabel(scope)} resource`}
                                    value={scopeId}
                                    onValueChange={setScopeId}
                                    placeholder={`Choose a ${roleScopeLabel(scope).toLowerCase()}`}
                                    options={resourceOptions.map((option) => ({
                                        value: option.id,
                                        label: option.label,
                                    }))}
                                />
                            ) : (
                                <TextInput
                                    value={scopeId}
                                    onChange={(event) => {
                                        setScopeId(event.target.value)
                                    }}
                                    mono
                                    autoComplete="off"
                                    placeholder={`${roleScopeLabel(scope).toLowerCase()} id`}
                                />
                            )}
                        </Field>
                    ) : null}
                </div>
            </Panel>

            <DataTable
                caption="Effective permissions"
                rows={rows}
                getRowId={(row) => row.permission}
                minWidth={760}
                columns={[
                    {
                        id: 'permission',
                        header: 'Permission',
                        primary: true,
                        cell: (row) => (
                            <span className="block">
                                <span className="block font-mono text-xs">
                                    {row.permission}
                                </span>
                                {row.grantId === null ? null : (
                                    <span className="text-muted-foreground block font-mono text-xs">
                                        grant {row.grantId}
                                    </span>
                                )}
                            </span>
                        ),
                    },
                    {
                        id: 'decision',
                        header: 'Decision',
                        cell: (row) => (
                            <span className="flex flex-col gap-1">
                                {decisionMark(row)}
                                {row.conditionRefusal === null ? null : (
                                    <span className="text-muted-foreground text-xs">
                                        {conditionRefusalLabel(
                                            row.conditionRefusal
                                        )}
                                    </span>
                                )}
                            </span>
                        ),
                    },
                    {
                        id: 'source',
                        header: 'Source',
                        cell: (row) => sourceLabel(row),
                    },
                    {
                        id: 'condition',
                        header: 'Condition',
                        cell: (row) =>
                            row.condition ??
                            (row.grantId === null ? 'Not recorded' : 'Always'),
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        cell: (row) =>
                            row.expiresAt === null ? (
                                <span className="text-muted-foreground">
                                    No expiry
                                </span>
                            ) : (
                                <Time value={row.expiresAt} />
                            ),
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-muted-foreground">
                            {subjectId.trim() === ''
                                ? 'Choose a person to read their effective access.'
                                : data === undefined
                                  ? 'Reading the effective grants…'
                                  : explainSummary(data)}
                        </p>
                        {data?.permission != null && data.allowed != null ? (
                            <Badge>{data.permission}</Badge>
                        ) : null}
                    </div>
                }
                loading={explain.isPending && subjectId.trim() !== ''}
                error={
                    explain.isError ? (
                        <ReadError
                            what="the effective permissions"
                            onRetry={() => void explain.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    subjectId.trim() === '' ? (
                        <p className="text-muted-foreground p-4 text-sm">
                            Choose a person to read their effective access.
                        </p>
                    ) : (
                        <p className="text-muted-foreground p-4 text-sm">
                            No permission was evaluated for this person at this
                            scope.
                        </p>
                    )
                }
            />

            <ViolationAlert violations={verdictViolations} />

            {data === undefined ? null : data.unattributed.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    Every visible permission is attributed to a grant.
                </p>
            ) : (
                <UnattributedAlert
                    entries={data.unattributed}
                    context="explain"
                />
            )}

            <Panel
                title="Simulate a change"
                description="Preview only — nothing is saved. The server evaluates the change against the same merge the gate uses and returns applied: false. Folded group grants contribute permissions; unmapped or out-of-scope group grants are reported as unattributed."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Change" required>
                        <Select
                            aria-label="Change kind"
                            value={kind}
                            onValueChange={(value) => {
                                if (value === 'grant' || value === 'revoke') {
                                    setKind(value)
                                }
                            }}
                            options={[
                                { value: 'grant', label: 'Grant' },
                                { value: 'revoke', label: 'Revoke' },
                            ]}
                        />
                    </Field>
                    <Field
                        label="Role"
                        optional
                        hint="Leave blank for direct permissions."
                    >
                        <Select
                            aria-label="Role"
                            value={roleId}
                            onValueChange={(value) => {
                                setRoleId(value)
                                const role = assignableRoles.find(
                                    (entry) => entry.id === value
                                )
                                if (role !== undefined) {
                                    setPermissionsText(
                                        role.permissions.join(', ')
                                    )
                                }
                            }}
                            placeholder="Direct permissions"
                            options={[
                                { value: '', label: 'Direct permissions' },
                                ...assignableRoles.map((role) => ({
                                    value: role.id,
                                    label: role.label,
                                })),
                            ]}
                        />
                    </Field>
                    <Field
                        label="Permissions"
                        required={roleId === ''}
                        optional={roleId !== ''}
                        hint={
                            roleId === ''
                                ? 'Comma-separated direct permissions.'
                                : 'Filled from the selected role. The role is authoritative, so these are not sent as a direct grant.'
                        }
                    >
                        <TextInput
                            value={permissionsText}
                            onChange={(event) => {
                                setPermissionsText(event.target.value)
                            }}
                            mono
                            autoComplete="off"
                            disabled={roleId !== ''}
                            placeholder="service:deploy, service:read"
                        />
                    </Field>
                    <Field label="Effect" required>
                        <Select
                            aria-label="Effect"
                            value={effect}
                            onValueChange={(value) => {
                                if (value === 'allow' || value === 'deny') {
                                    setEffect(value)
                                }
                            }}
                            options={[
                                { value: 'allow', label: 'Allow' },
                                { value: 'deny', label: 'Deny' },
                            ]}
                        />
                    </Field>
                    <Field
                        label="Expires"
                        optional
                        error={
                            expiryInvalid
                                ? 'Enter a date and time, or leave it blank'
                                : undefined
                        }
                    >
                        <TextInput
                            type="datetime-local"
                            value={expiresAt}
                            onChange={(event) => {
                                setExpiresAt(event.target.value)
                            }}
                        />
                    </Field>
                    <Field label="Condition" optional>
                        <Select
                            aria-label="Condition"
                            value={conditionKind}
                            onValueChange={(value) => {
                                if (
                                    value === 'none' ||
                                    value === 'owner' ||
                                    value === 'environment' ||
                                    value === 'time' ||
                                    value === 'ip' ||
                                    value === 'cidr' ||
                                    value === 'ip-range' ||
                                    value === 'weekday'
                                ) {
                                    setConditionKind(value)
                                    setOwnerId('')
                                    setEnvironmentKind('')
                                    setNotBefore('')
                                    setNotAfter('')
                                    setIp('')
                                    setCidr('')
                                    setIpFrom('')
                                    setIpTo('')
                                    setWeekdays([])
                                }
                            }}
                            options={[
                                { value: 'none', label: 'No condition' },
                                { value: 'owner', label: 'Owner' },
                                {
                                    value: 'environment',
                                    label: 'Environment',
                                },
                                { value: 'time', label: 'Time' },
                                { value: 'ip', label: 'IP range' },
                                {
                                    value: 'cidr',
                                    label: CONDITION_COPY.cidrOption,
                                },
                                {
                                    value: 'ip-range',
                                    label: CONDITION_COPY.ipRangeOption,
                                },
                                {
                                    value: 'weekday',
                                    label: CONDITION_COPY.weekdayOption,
                                },
                            ]}
                        />
                    </Field>
                    {conditionKind === 'none' ? null : conditionKind ===
                      'time' ? (
                        <>
                            <Field
                                label="Not before (`notBefore`)"
                                optional
                                hint={GRANT_CONDITION_HINT.time}
                            >
                                <TextInput
                                    type="datetime-local"
                                    value={notBefore}
                                    onChange={(event) => {
                                        setNotBefore(event.target.value)
                                    }}
                                />
                            </Field>
                            <Field label="Not after (`notAfter`)" optional>
                                <TextInput
                                    type="datetime-local"
                                    value={notAfter}
                                    onChange={(event) => {
                                        setNotAfter(event.target.value)
                                    }}
                                />
                            </Field>
                        </>
                    ) : conditionKind === 'ip-range' ? (
                        <>
                            <Field
                                label={CONDITION_COPY.ipRangeFromLabel}
                                optional
                                hint={GRANT_CONDITION_HINT['ip-range']}
                            >
                                <TextInput
                                    value={ipFrom}
                                    onChange={(event) => {
                                        setIpFrom(event.target.value)
                                    }}
                                    mono
                                    autoComplete="off"
                                    placeholder={
                                        CONDITION_COPY.ipFromPlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={CONDITION_COPY.ipRangeToLabel}
                                optional
                            >
                                <TextInput
                                    value={ipTo}
                                    onChange={(event) => {
                                        setIpTo(event.target.value)
                                    }}
                                    mono
                                    autoComplete="off"
                                    placeholder={CONDITION_COPY.ipToPlaceholder}
                                />
                            </Field>
                        </>
                    ) : conditionKind === 'weekday' ? (
                        <Field
                            label={GRANT_CONDITION_LABEL.weekday}
                            optional
                            hint={GRANT_CONDITION_HINT.weekday}
                        >
                            <div className="flex flex-wrap gap-3">
                                {CONDITION_COPY.weekdays.map((day) => (
                                    <label
                                        key={day.value}
                                        className="flex items-center gap-2 text-sm"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={weekdays.includes(
                                                day.value
                                            )}
                                            onChange={(event) => {
                                                const checked =
                                                    event.target.checked
                                                setWeekdays((current) =>
                                                    checked
                                                        ? [
                                                              ...new Set([
                                                                  ...current,
                                                                  day.value,
                                                              ]),
                                                          ].sort(
                                                              (left, right) =>
                                                                  left - right
                                                          )
                                                        : current.filter(
                                                              (value) =>
                                                                  value !==
                                                                  day.value
                                                          )
                                                )
                                            }}
                                        />
                                        <span>{day.label}</span>
                                    </label>
                                ))}
                            </div>
                        </Field>
                    ) : (
                        <Field
                            label={GRANT_CONDITION_LABEL[conditionKind]}
                            optional
                            hint={GRANT_CONDITION_HINT[conditionKind]}
                        >
                            {conditionKind === 'owner' ? (
                                <TextInput
                                    value={ownerId}
                                    onChange={(event) => {
                                        setOwnerId(event.target.value)
                                    }}
                                    mono
                                    autoComplete="off"
                                    placeholder="owner account id"
                                />
                            ) : conditionKind === 'environment' ? (
                                <TextInput
                                    value={environmentKind}
                                    onChange={(event) => {
                                        setEnvironmentKind(event.target.value)
                                    }}
                                    mono
                                    autoComplete="off"
                                    placeholder="staging or production"
                                />
                            ) : conditionKind === 'cidr' ? (
                                <TextInput
                                    value={cidr}
                                    onChange={(event) => {
                                        setCidr(event.target.value)
                                    }}
                                    mono
                                    autoComplete="off"
                                    placeholder={CONDITION_COPY.cidrPlaceholder}
                                />
                            ) : (
                                <TextInput
                                    value={ip}
                                    onChange={(event) => {
                                        setIp(event.target.value)
                                    }}
                                    mono
                                    autoComplete="off"
                                    placeholder="10.0.0.0/8"
                                />
                            )}
                        </Field>
                    )}
                    {conditionKind === 'cidr' ||
                    conditionKind === 'ip-range' ||
                    conditionKind === 'weekday' ? (
                        <p className="text-muted-foreground text-sm sm:col-span-2">
                            {CONDITION_COPY.requestFactNote}
                        </p>
                    ) : null}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <Button
                        variant="primary"
                        loading={simulate.pending}
                        disabled={
                            subjectId.trim() === '' ||
                            (roleId === '' && permissions.length === 0) ||
                            (roleId !== '' &&
                                !assignableRoles.some(
                                    (role) => role.id === roleId
                                )) ||
                            expiryInvalid
                        }
                        onClick={submit}
                    >
                        Preview change
                    </Button>
                    <p className="text-muted-foreground text-sm">
                        Preview only — nothing is saved.
                    </p>
                </div>
                {simulate.isError ? (
                    <div className="mt-4">
                        <ReadError
                            what="the simulation"
                            onRetry={() => {
                                simulate.reset()
                            }}
                        />
                    </div>
                ) : null}
                {simulation !== undefined && summary !== null ? (
                    <div className="mt-4 space-y-3">
                        {summary.risky ? (
                            <InlineAlert
                                tone="warn"
                                title="This adds a reveal or admin permission"
                            >
                                {summary.riskyPermissions.join(', ')}. Read what
                                it exposes before you save anything; this
                                preview did not.
                            </InlineAlert>
                        ) : null}
                        <InlineAlert
                            tone="info"
                            title="Preview only — nothing is saved"
                        >
                            <p>
                                {summary.before} → {summary.after}.
                            </p>
                            <p>{summary.added}.</p>
                            <p>{summary.removed}.</p>
                            <p>{summary.denied}.</p>
                        </InlineAlert>
                        {simulation.unattributed.length === 0 ? null : (
                            <UnattributedAlert
                                entries={simulation.unattributed}
                                context="simulate"
                            />
                        )}
                        <ViolationAlert violations={simulatedViolations} />
                        <DataTable
                            caption="Simulated decisions"
                            rows={simulation.decisions}
                            getRowId={(row) => row.permission}
                            minWidth={720}
                            columns={[
                                {
                                    id: 'permission',
                                    header: 'Permission',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="font-mono text-xs">
                                            {row.permission}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'decision',
                                    header: 'Decision',
                                    cell: (row) => (
                                        <span className="flex flex-col gap-1">
                                            {decisionMark(row)}
                                            {row.conditionRefusal ===
                                            null ? null : (
                                                <span className="text-muted-foreground text-xs">
                                                    {conditionRefusalLabel(
                                                        row.conditionRefusal
                                                    )}
                                                </span>
                                            )}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'reason',
                                    header: 'Reason',
                                    cell: (row) => row.reason,
                                },
                                {
                                    id: 'grant',
                                    header: 'Grant',
                                    cell: (row) =>
                                        row.grantId === null ? (
                                            <span className="text-muted-foreground">
                                                None
                                            </span>
                                        ) : (
                                            <span className="font-mono text-xs">
                                                {row.grantId}
                                            </span>
                                        ),
                                },
                                {
                                    id: 'conditions',
                                    header: 'Conditions',
                                    cell: (row) =>
                                        row.conditions.length === 0
                                            ? 'Always'
                                            : row.conditions.join('; '),
                                },
                                {
                                    id: 'expires',
                                    header: 'Expires',
                                    cell: (row) =>
                                        row.expiresAt === null ? (
                                            <span className="text-muted-foreground">
                                                No expiry
                                            </span>
                                        ) : (
                                            <Time value={row.expiresAt} />
                                        ),
                                },
                            ]}
                        />
                    </div>
                ) : null}
            </Panel>

            <DataTable
                caption="Recent explain decisions"
                rows={decisionRows}
                getRowId={(row) => String(row.id)}
                minWidth={860}
                columns={[
                    {
                        id: 'at',
                        header: 'When',
                        cell: (row) => <Time value={row.at} />,
                    },
                    {
                        id: 'permission',
                        header: 'Permission',
                        primary: true,
                        cell: (row) => (
                            <span className="block">
                                <span className="block font-mono text-xs">
                                    {row.permission}
                                </span>
                                <span className="text-muted-foreground block text-xs">
                                    {row.resource}:{row.action}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'decision',
                        header: 'Decision',
                        cell: (row) =>
                            row.decision === 'allow' ? (
                                <StatusMark tone="live" word="Allowed" />
                            ) : (
                                <StatusMark tone="fault" word="Denied" />
                            ),
                    },
                    {
                        id: 'mode',
                        header: 'Mode',
                        cell: (row) => (
                            <Badge>
                                {row.mode === 'enforce'
                                    ? row.enforced
                                        ? 'Enforced'
                                        : 'Enforce, refused'
                                    : 'Shadow'}
                            </Badge>
                        ),
                    },
                    {
                        id: 'actor',
                        header: 'Actor',
                        cell: (row) =>
                            row.actorRole === null
                                ? row.actorId
                                : `${row.actorId} (${row.actorRole})`,
                    },
                    {
                        id: 'reason',
                        header: 'Reason',
                        cell: (row) => row.reason,
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-muted-foreground">
                            Authorization decisions recorded by the
                            explain/preview path and persisted by identity,
                            newest first. A shadow row is an evaluation, not a
                            live request-gate decision.
                            {decisions.data === undefined
                                ? ''
                                : ` The log keeps the newest ${String(decisions.data.bounded)}; the ${String(decisionRows.length)} most recent are shown.`}
                        </p>
                    </div>
                }
                loading={decisions.isPending}
                error={
                    decisions.isError ? (
                        <ReadError
                            what="the decision log"
                            onRetry={() => void decisions.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <p className="text-muted-foreground p-4 text-sm">
                        No explain decision has been recorded yet.
                    </p>
                }
            />
        </section>
    )
}
