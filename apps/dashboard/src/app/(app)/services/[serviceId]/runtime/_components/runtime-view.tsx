'use client'

import { Copy, Download, Minus, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'

import type {
    ServiceRuntimeHealthCheck,
    ServiceRuntimeOverview,
    ServiceRuntimePlacement,
    ServiceRuntimePlacementNode,
    ServiceRuntimeVolume,
    ServiceRuntimeVolumeBackup,
} from '@deployer/bff-contracts'
import {
    Button,
    Checkbox,
    ConfirmDialog,
    DataTable,
    Disclosure,
    EmptyState,
    errorMessage,
    Field,
    formatBytes,
    formatNumber,
    FormSheet,
    IconButton,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    Select,
    SkeletonCard,
    StatusMark,
    Textarea,
    TextInput,
    Time,
    useFormState,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    backupEncryptionStatus,
    backupRemoteStatus,
    drillDetail,
    drillStatus,
    encryptionKeyStatus,
} from '@/domains/backups/model'
import {
    useDockerCleanupStatus,
    useRunDockerCleanup,
} from '@/domains/docker-cleanup/hooks'
import { cleanupReason } from '@/domains/docker-cleanup/model'
import { useFleetImages, usePruneImages } from '@/domains/fleet/hooks'
import {
    NumberField,
    QuantityField,
    UnsavedBar,
    useDraft,
} from '@/domains/service-config/components/fields'
import {
    countRuntimeDraftErrors,
    draftFromOverview,
    draftToBuilderConfigYaml,
    draftToSaveBody,
    isProductionEnvironment,
    preferredSleepEnvironment,
    sleepConfirmation,
    useCopyVolumeBackup,
    useCreateVolumeBackup,
    useDeleteVolumeBackup,
    useDownloadVolumeBackup,
    useDrillVolumeBackup,
    useCheckImageUpdate,
    useRestartService,
    useRestoreVolumeBackup,
    useRuntimeImageUpdate,
    useRuntimeOverview,
    useRuntimePlacement,
    useRuntimeVolumeBackups,
    useRuntimeVolumes,
    useSaveRuntime,
    useScaleRuntime,
    useSleepPreview,
    useWakePreview,
    validateRuntimeDraft,
    type RuntimeAutoSleepDraft,
    type RuntimeAutoSleepScheduleDraft,
    type RuntimeDraft,
    type RuntimeProcessDraft,
} from '@/domains/service-config/hooks/runtime-hooks'
import { useServiceEnvironments } from '@/domains/services/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { ReleasesReleaseId, ServicesServiceId } from '@/routes'
import { usePush } from '@/routes/hooks'

import {
    imageUpdateLines,
    imageUpdateVerdictTone,
    unusedImagePreview,
} from './image-update-model'

const STRATEGY_OPTIONS = [
    {
        value: 'rolling',
        label: 'Rolling (start-first)',
        description:
            'Start the new version, verify it, then retire the old one.',
    },
    {
        value: 'recreate',
        label: 'Recreate (stop-first)',
        description:
            'Stop the old version first. Downtime, fastest convergence.',
    },
    {
        value: 'blue-green',
        label: 'Blue-green',
        description:
            'Run both versions, verify the new one, drain the old one.',
    },
    {
        value: 'canary',
        label: 'Canary',
        description:
            'Run both versions for an observation window before retiring the old one.',
    },
]

const STRATEGY_OVERRIDE_OPTIONS = [
    {
        value: '',
        label: 'Use service default',
        description: 'No environment-specific override.',
    },
    ...STRATEGY_OPTIONS,
]

const AUTO_SLEEP_OPTIONS = [
    {
        value: 'sleep',
        label: 'Sleep when idle',
        description:
            'Scale to zero after the idle timeout and wake on the next visit.',
    },
    {
        value: 'never',
        label: 'Never sleep',
        description: 'Keep the workload running even when nobody visits it.',
    },
]

const AUTO_SLEEP_OVERRIDE_OPTIONS = [
    {
        value: '',
        label: 'Use service default',
        description: 'No environment-specific policy.',
    },
    ...AUTO_SLEEP_OPTIONS,
]

const AUTO_SLEEP_SCOPE_OPTIONS = [
    {
        value: 'previews',
        label: 'Previews only',
        description:
            'Production and staging stay warm; branch previews still sleep when idle.',
    },
    {
        value: 'all',
        label: 'All environments',
        description:
            'Every environment, including production and staging, sleeps after its own idle timeout.',
    },
]

const AUTO_SLEEP_SCOPE_OVERRIDE_OPTIONS = [
    {
        value: '',
        label: 'Use service default',
        description: 'Inherit the service-wide scope.',
    },
    ...AUTO_SLEEP_SCOPE_OPTIONS,
]

/** FEAT-067: the severities a finding can be blocked at, severest first. */
const SECURITY_SCAN_THRESHOLD_OPTIONS = [
    {
        value: 'critical',
        label: 'Critical',
        description: 'Only critical findings block the release.',
    },
    {
        value: 'high',
        label: 'High and critical',
        description: 'High or critical findings block the release (default).',
    },
    {
        value: 'medium',
        label: 'Medium and above',
        description: 'Medium, high or critical findings block the release.',
    },
    {
        value: 'low',
        label: 'Low and above',
        description: 'Low, medium, high or critical findings block it.',
    },
    {
        value: 'negligible',
        label: 'Negligible and above',
        description:
            'Every severity the scanners report except unknown blocks it.',
    },
    {
        value: 'unknown',
        label: 'Any finding',
        description: 'Every finding blocks it, including an unknown severity.',
    },
]

/** ISO-8601 weekday numbers: 1 = Monday … 7 = Sunday. */
const WEEKDAY_OPTIONS = [
    { value: 1, label: 'Mon' },
    { value: 2, label: 'Tue' },
    { value: 3, label: 'Wed' },
    { value: 4, label: 'Thu' },
    { value: 5, label: 'Fri' },
    { value: 6, label: 'Sat' },
    { value: 7, label: 'Sun' },
] as const

const RESTART_OPTIONS = [
    {
        value: 'default',
        label: 'Runner default',
        description: 'Keep the restart policy the runner ships with.',
    },
    {
        value: 'any',
        label: 'Always',
        description: 'Restart whenever the instance stops.',
    },
    {
        value: 'on-failure',
        label: 'On failure',
        description: 'Restart only after a crash, up to a limit.',
    },
    {
        value: 'none',
        label: 'Never',
        description: 'Leave a stopped instance stopped.',
    },
]

/** FEAT-045: the scheduler placement preference. `''` stores no strategy. */
const PLACEMENT_STRATEGY_OPTIONS = [
    {
        value: '',
        label: 'Runner default',
        description: "Keep the scheduler's own packing.",
    },
    {
        value: 'spread',
        label: 'Spread across nodes',
        description:
            'Balance tasks across the nodes that match the constraints.',
    },
    {
        value: 'none',
        label: 'No preference',
        description: 'Do not ask the scheduler to spread tasks.',
    },
]

const UPDATE_ORDER_OPTIONS = [
    {
        value: '',
        label: 'Runner default',
        description: "Keep the scheduler's replacement order.",
    },
    {
        value: 'start-first',
        label: 'Start the new task first',
        description:
            'Start and verify the replacement before stopping the old task.',
    },
    {
        value: 'stop-first',
        label: 'Stop the old task first',
        description:
            'Accept downtime for the slot; the default for a recreate.',
    },
]

const UPDATE_FAILURE_ACTION_OPTIONS = [
    {
        value: '',
        label: 'Runner default',
        description: "Keep the scheduler's failure action.",
    },
    {
        value: 'rollback',
        label: 'Roll back automatically',
        description: 'Return to the previous task spec when the update fails.',
    },
    {
        value: 'pause',
        label: 'Pause and wait',
        description: 'Stop replacing tasks until a person resumes the update.',
    },
    {
        value: 'continue',
        label: 'Continue with the rest',
        description: 'Keep replacing the remaining tasks after a failure.',
    },
]

/**
 * The environments the editor rendered before it read the service's real list.
 * They are a loading fallback only: stored override keys are always added, and
 * the real environment list wins as soon as it arrives.
 */
const LEGACY_ENVIRONMENT_NAMES = [
    'production',
    'staging',
    'preview',
    'development',
] as const

export function RuntimeView({ serviceId }: { serviceId: string }) {
    const overview = useRuntimeOverview(serviceId)
    const placement = useRuntimePlacement(serviceId)

    if (!overview.data || !placement.data) {
        if (overview.isError || placement.isError) {
            return (
                <ReadError
                    what="the runtime settings"
                    onRetry={() => {
                        void overview.refetch()
                        void placement.refetch()
                    }}
                />
            )
        }
        return <SkeletonCard lines={8} />
    }

    return (
        <RuntimeEditor
            serviceId={serviceId}
            saved={overview.data}
            placement={placement.data}
        />
    )
}

function RuntimeEditor({
    serviceId,
    saved,
    placement,
}: {
    serviceId: string
    saved: ServiceRuntimeOverview
    placement: ServiceRuntimePlacement
}) {
    const environments = useServiceEnvironments(serviceId)
    const environmentNames = environments.data
        ? environments.data.environments.map((environment) => environment.name)
        : LEGACY_ENVIRONMENT_NAMES
    const {
        value: runtime,
        update,
        dirty,
        discard,
    } = useDraft(draftFromOverview(saved, environmentNames))
    const save = useSaveRuntime(serviceId)
    const scale = useScaleRuntime(serviceId)
    const pushRelease = usePush(ReleasesReleaseId)
    const restart = useRestartService(serviceId, {
        onStarted: (releaseId) => {
            pushRelease({ releaseId })
        },
    })
    const sleepPreview = useSleepPreview(serviceId)
    const wakePreview = useWakePreview(serviceId, {
        onStarted: (releaseId) => {
            pushRelease({ releaseId })
        },
    })
    const [portOpen, setPortOpen] = useState(false)
    const [restartOpen, setRestartOpen] = useState(false)
    const [sleepChoice, setSleepChoice] = useState<string | null>(null)
    const [sleepOpen, setSleepOpen] = useState(false)

    const sleepEnvironments = environments.data?.environments ?? []
    const preferredSleep = preferredSleepEnvironment(sleepEnvironments)
    const sleepEnvironment =
        sleepEnvironments.find(
            (environment) => environment.name === sleepChoice
        ) ??
        preferredSleep ??
        null
    const sleepTarget = sleepConfirmation(sleepEnvironment)

    const set = <K extends keyof RuntimeDraft>(
        key: K,
        next: RuntimeDraft[K]
    ) => {
        update((current) => ({ ...current, [key]: next }))
    }

    const errors = validateRuntimeDraft(runtime)
    const errorCount = countRuntimeDraftErrors(errors)
    const base = ServicesServiceId({ serviceId })

    return (
        <>
            <PortPanel
                serviceId={serviceId}
                serviceName={saved.service.name}
                port={saved.service.port}
                open={portOpen}
                onOpenChange={setPortOpen}
            />

            <Panel
                title="Scaling"
                description="The desired number of instances of this service."
                padded
            >
                <div className="space-y-5">
                    <Field
                        label="Replicas"
                        hint="Instances of this service. Use 0 to keep it deployed with nothing running."
                        error={errors.replicas}
                    >
                        <div className="flex items-center gap-2">
                            <IconButton
                                aria-label="Remove a replica"
                                disabled={runtime.replicas <= 0}
                                onClick={() => {
                                    set(
                                        'replicas',
                                        Math.max(0, runtime.replicas - 1)
                                    )
                                }}
                            >
                                <Minus />
                            </IconButton>
                            <NumberField
                                integer
                                className="w-20 text-center"
                                value={runtime.replicas}
                                onValueChange={(next) => {
                                    set('replicas', next)
                                }}
                            />
                            <IconButton
                                aria-label="Add a replica"
                                onClick={() => {
                                    set('replicas', runtime.replicas + 1)
                                }}
                            >
                                <Plus />
                            </IconButton>
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={scale.pending}
                                disabled={save.pending}
                                onClick={() => {
                                    scale.mutate(runtime.replicas)
                                }}
                            >
                                Apply to running service
                            </Button>
                        </div>
                    </Field>
                    <p className="text-muted-foreground text-sm">
                        Autoscaling is not served by the API yet. This count is
                        the fixed desired state the next rollout applies.
                    </p>
                </div>
            </Panel>

            <Panel
                title="Restart"
                description="Deploy the service's last successful release again, without rebuilding it."
                padded
            >
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-muted-foreground max-w-prose text-sm">
                        A restart starts a new release from the image the last
                        successful release recorded. Saved runtime and variable
                        changes take effect when that release starts.
                    </p>
                    <Button
                        onClick={() => {
                            setRestartOpen(true)
                        }}
                    >
                        Restart service
                    </Button>
                </div>
                <ConfirmDialog
                    open={restartOpen}
                    onOpenChange={setRestartOpen}
                    title="Restart the service?"
                    consequence="The runtime deploys the last successful release again from its recorded image; nothing is rebuilt. If the service has no successful release, nothing is queued."
                    confirmLabel="Restart service"
                    destructive={false}
                    pending={restart.pending}
                    onConfirm={() => restart.mutateAsync()}
                />
            </Panel>

            <Panel
                title="Resources"
                description="A reservation is what the scheduler sets aside. A limit is the most an instance may use."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="CPU limit"
                        hint="Cores, like 0.5. Empty means no limit."
                        error={errors.cpu}
                    >
                        <NumberField
                            allowEmpty
                            value={runtime.cpuLimit}
                            onValueChange={(next) => {
                                set('cpuLimit', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="CPU reservation"
                        hint="Cores. Empty reserves nothing."
                    >
                        <NumberField
                            allowEmpty
                            value={runtime.cpuReservation}
                            onValueChange={(next) => {
                                set('cpuReservation', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Memory limit"
                        hint="An instance over this is restarted. Empty means no limit."
                        error={errors.memory}
                    >
                        <QuantityField
                            allowEmpty
                            unitLabel="Memory limit unit"
                            value={runtime.memoryLimitMiB}
                            onValueChange={(next) => {
                                set('memoryLimitMiB', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Memory reservation"
                        hint="Empty reserves nothing."
                    >
                        <QuantityField
                            allowEmpty
                            unitLabel="Memory reservation unit"
                            value={runtime.memoryReservationMiB}
                            onValueChange={(next) => {
                                set('memoryReservationMiB', next)
                            }}
                        />
                    </Field>
                </div>
            </Panel>

            <Panel title="Process" padded>
                <div className="space-y-4">
                    <Field
                        label="Start command"
                        hint="Replaces the image's default command. Empty keeps the default."
                        optional
                    >
                        <TextInput
                            mono
                            autoComplete="off"
                            placeholder="node dist/main.js"
                            value={runtime.startCommand}
                            onChange={(event) => {
                                set('startCommand', event.target.value)
                            }}
                        />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Restart policy">
                            <Select
                                value={runtime.restartCondition ?? 'default'}
                                options={RESTART_OPTIONS}
                                onValueChange={(next) => {
                                    set(
                                        'restartCondition',
                                        next === 'default'
                                            ? null
                                            : (next as
                                                  'none' | 'on-failure' | 'any')
                                    )
                                }}
                            />
                        </Field>
                        {runtime.restartCondition === 'on-failure' ? (
                            <Field
                                label="Maximum retries"
                                error={errors.maxRetries}
                            >
                                <NumberField
                                    integer
                                    value={runtime.maxAttempts}
                                    onValueChange={(next) => {
                                        set('maxAttempts', next)
                                    }}
                                />
                            </Field>
                        ) : null}
                    </div>
                </div>
            </Panel>

            <Panel
                title="Preview lifecycle"
                description="Previews can scale to zero when idle and wake on the next visit."
                padded
            >
                <div className="space-y-4">
                    <Field
                        label="Environment to sleep"
                        hint="Sleep acts on one environment's newest successful deployment. Production is never preselected: choose it explicitly, then type its name to confirm."
                    >
                        <Select
                            value={sleepEnvironment?.name ?? ''}
                            onValueChange={setSleepChoice}
                            options={sleepEnvironments.map((environment) => ({
                                value: environment.name,
                                label: environment.name,
                            }))}
                            placeholder={
                                environments.isPending
                                    ? 'Loading environments…'
                                    : 'Choose an environment'
                            }
                            disabled={
                                environments.isPending ||
                                sleepEnvironments.length === 0
                            }
                        />
                    </Field>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            variant="secondary"
                            loading={sleepPreview.pending}
                            disabled={
                                wakePreview.pending ||
                                sleepEnvironment === null ||
                                sleepTarget === null
                            }
                            onClick={() => {
                                setSleepOpen(true)
                            }}
                        >
                            Sleep now
                        </Button>
                        <Button
                            loading={wakePreview.pending}
                            disabled={sleepPreview.pending}
                            onClick={() => {
                                wakePreview.mutate()
                            }}
                        >
                            Wake now
                        </Button>
                    </div>
                    {environments.isError ? (
                        <InlineAlert
                            tone="danger"
                            title="The environments could not be read"
                        >
                            Sleep needs a target environment, and the list could
                            not be loaded. Retry before sleeping a preview.
                        </InlineAlert>
                    ) : !environments.isPending &&
                      sleepEnvironments.length === 0 ? (
                        <InlineAlert
                            tone="warn"
                            title="Sleep needs a target environment"
                        >
                            This service has no environment yet. Add an
                            environment before sleeping a preview; sleep never
                            falls back to another environment.
                        </InlineAlert>
                    ) : null}
                </div>
                <p className="text-muted-foreground mt-3 max-w-prose text-sm">
                    Sleeping acts on one environment&apos;s newest successful
                    deployment: it stops that release&apos;s containers but
                    keeps the image and sealed release. Waking replays them
                    without a build, and the preview route points at a starting
                    page until the new release is ready. Idle previews are slept
                    automatically.
                </p>
                <ConfirmDialog
                    open={sleepOpen}
                    onOpenChange={setSleepOpen}
                    title={sleepTarget?.title ?? 'Sleep an environment'}
                    consequence={
                        sleepTarget?.consequence ??
                        'Choose the environment to sleep first.'
                    }
                    confirmLabel={
                        sleepEnvironment === null
                            ? 'Sleep preview'
                            : `Sleep ${sleepEnvironment.name}`
                    }
                    {...(sleepTarget?.confirmPhrase
                        ? { confirmPhrase: sleepTarget.confirmPhrase }
                        : {})}
                    pending={sleepPreview.pending}
                    onConfirm={async () => {
                        if (sleepEnvironment === null) return
                        await sleepPreview.mutateAsync({
                            environment: sleepEnvironment.name,
                            confirmProduction:
                                isProductionEnvironment(sleepEnvironment),
                        })
                    }}
                />
                {errors.autoSleep ? (
                    <InlineAlert
                        tone="danger"
                        title="Fix the auto-sleep policy"
                    >
                        {errors.autoSleep}
                    </InlineAlert>
                ) : null}
                {errors.autoSleepSchedule ? (
                    <InlineAlert tone="danger" title="Fix the sleep schedule">
                        {errors.autoSleepSchedule}
                    </InlineAlert>
                ) : null}
                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Auto-sleep"
                        hint="The service default for every environment; an environment override wins at deploy time."
                    >
                        <Select
                            value={runtime.autoSleepEnabled ? 'sleep' : 'never'}
                            options={AUTO_SLEEP_OPTIONS}
                            onValueChange={(next) => {
                                set('autoSleepEnabled', next === 'sleep')
                            }}
                        />
                    </Field>
                    <Field
                        label="Applies to"
                        hint="Previews only keeps production and staging warm. All environments lets each stable release sleep on its own idle clock."
                    >
                        <Select
                            value={runtime.autoSleepApplyTo}
                            options={AUTO_SLEEP_SCOPE_OPTIONS}
                            onValueChange={(next) => {
                                set(
                                    'autoSleepApplyTo',
                                    next === 'all' ? 'all' : 'previews'
                                )
                            }}
                        />
                    </Field>
                    <Field
                        label="Idle timeout"
                        hint="Seconds without a visit before the workload sleeps. 0 uses the platform default."
                    >
                        <NumberField
                            integer
                            value={runtime.autoSleepIdleSeconds}
                            onValueChange={(next) => {
                                set('autoSleepIdleSeconds', next)
                            }}
                        />
                    </Field>
                </div>
                <div className="mt-6 space-y-4 rounded-lg border border-border p-4">
                    <Checkbox
                        checked={runtime.autoSleepScheduleEnabled}
                        onCheckedChange={(checked) => {
                            set('autoSleepScheduleEnabled', checked)
                        }}
                        label="Sleep on a schedule"
                        description="Only applies while auto-sleep is on. Inside the window the preview sleeps on the next sweep, even if it was just visited; outside it the idle timeout still applies."
                    />
                    {runtime.autoSleepScheduleEnabled ? (
                        <AutoSleepScheduleFields
                            schedule={{
                                timezone: runtime.autoSleepScheduleTimezone,
                                start: runtime.autoSleepScheduleStart,
                                end: runtime.autoSleepScheduleEnd,
                                days: runtime.autoSleepScheduleDays,
                            }}
                            onChange={(schedule) => {
                                update((current) => ({
                                    ...current,
                                    autoSleepScheduleTimezone:
                                        schedule.timezone,
                                    autoSleepScheduleStart: schedule.start,
                                    autoSleepScheduleEnd: schedule.end,
                                    autoSleepScheduleDays: schedule.days,
                                }))
                            }}
                        />
                    ) : null}
                </div>
                <div className="mt-6 space-y-3">
                    <p className="text-muted-foreground text-sm">
                        Per-environment overrides. A deploy reads the policy for
                        its target environment, falling back to the service
                        default.
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                        {Object.keys(runtime.environmentAutoSleep).map(
                            (environment) => {
                                const policy =
                                    runtime.environmentAutoSleep[environment]
                                const updatePolicy = (
                                    patch: Partial<RuntimeAutoSleepDraft>
                                ) => {
                                    set('environmentAutoSleep', {
                                        ...runtime.environmentAutoSleep,
                                        [environment]: {
                                            enabled: policy?.enabled ?? null,
                                            idleSeconds:
                                                policy?.idleSeconds ?? 0,
                                            schedule: policy?.schedule ?? null,
                                            applyTo: policy?.applyTo ?? null,
                                            ...patch,
                                        },
                                    })
                                }
                                return (
                                    <div
                                        key={environment}
                                        className="space-y-4 rounded-lg border border-border p-4"
                                    >
                                        <Field
                                            label={
                                                environment
                                                    .charAt(0)
                                                    .toUpperCase() +
                                                environment.slice(1)
                                            }
                                            hint="0 inherits the service or platform idle timeout."
                                        >
                                            <div className="flex gap-2">
                                                <Select
                                                    value={
                                                        policy?.enabled ===
                                                            null ||
                                                        policy?.enabled ===
                                                            undefined
                                                            ? ''
                                                            : policy.enabled
                                                              ? 'sleep'
                                                              : 'never'
                                                    }
                                                    options={
                                                        AUTO_SLEEP_OVERRIDE_OPTIONS
                                                    }
                                                    onValueChange={(next) => {
                                                        updatePolicy({
                                                            enabled:
                                                                next === ''
                                                                    ? null
                                                                    : next ===
                                                                      'sleep',
                                                        })
                                                    }}
                                                />
                                                <NumberField
                                                    integer
                                                    aria-label={`${environment} idle timeout`}
                                                    value={
                                                        policy?.idleSeconds ?? 0
                                                    }
                                                    disabled={
                                                        policy?.enabled ===
                                                            null ||
                                                        policy?.enabled ===
                                                            undefined
                                                    }
                                                    onValueChange={(next) => {
                                                        updatePolicy({
                                                            idleSeconds: next,
                                                        })
                                                    }}
                                                />
                                            </div>
                                        </Field>
                                        <Field
                                            label="Applies to"
                                            hint="Inherit the service scope, or override it for this environment."
                                        >
                                            <Select
                                                value={policy?.applyTo ?? ''}
                                                options={
                                                    AUTO_SLEEP_SCOPE_OVERRIDE_OPTIONS
                                                }
                                                disabled={
                                                    policy?.enabled === null ||
                                                    policy?.enabled ===
                                                        undefined
                                                }
                                                onValueChange={(next) => {
                                                    updatePolicy({
                                                        applyTo:
                                                            next === ''
                                                                ? null
                                                                : next === 'all'
                                                                  ? 'all'
                                                                  : 'previews',
                                                    })
                                                }}
                                            />
                                        </Field>
                                        <Checkbox
                                            checked={
                                                policy?.schedule !== null &&
                                                policy?.schedule !== undefined
                                            }
                                            onCheckedChange={(checked) => {
                                                updatePolicy({
                                                    schedule: checked
                                                        ? {
                                                              timezone:
                                                                  runtime.autoSleepScheduleTimezone.trim() ===
                                                                  ''
                                                                      ? 'UTC'
                                                                      : runtime.autoSleepScheduleTimezone,
                                                              start: runtime.autoSleepScheduleStart,
                                                              end: runtime.autoSleepScheduleEnd,
                                                              days: [
                                                                  ...runtime.autoSleepScheduleDays,
                                                              ],
                                                          }
                                                        : null,
                                                })
                                            }}
                                            label="Custom sleep schedule"
                                            description="Off inherits the service window."
                                        />
                                        {policy?.schedule ? (
                                            <AutoSleepScheduleFields
                                                schedule={policy.schedule}
                                                onChange={(schedule) => {
                                                    updatePolicy({ schedule })
                                                }}
                                            />
                                        ) : null}
                                    </div>
                                )
                            }
                        )}
                    </div>
                </div>
            </Panel>

            <Panel
                title="Autoscaling"
                description="Horizontal scaling samples the newest release's running tasks and adjusts the swarm service within the bounds."
                padded
            >
                {errors.autoscaling ? (
                    <InlineAlert
                        tone="danger"
                        title="Fix the autoscaling policy"
                    >
                        {errors.autoscaling}
                    </InlineAlert>
                ) : null}
                <Checkbox
                    checked={runtime.autoscalingEnabled}
                    onCheckedChange={(checked) => {
                        set('autoscalingEnabled', checked)
                    }}
                    label="Enable autoscaling"
                    description="Only an active swarm can scale horizontally. Plain Docker, static and compose services store the policy but report it unsupported; an enabled policy applies to the newest successful release on the next autoscaler pass."
                />
                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Minimum replicas"
                        hint="The floor the autoscaler never goes below."
                    >
                        <NumberField
                            integer
                            value={runtime.autoscalingMinReplicas}
                            onValueChange={(next) => {
                                set('autoscalingMinReplicas', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Maximum replicas"
                        hint="The ceiling the autoscaler never exceeds."
                    >
                        <NumberField
                            integer
                            value={runtime.autoscalingMaxReplicas}
                            onValueChange={(next) => {
                                set('autoscalingMaxReplicas', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Target CPU %"
                        hint="Average task CPU as a percentage of one core. 0 disables the CPU signal."
                    >
                        <NumberField
                            integer
                            value={runtime.autoscalingTargetCpuPercent}
                            onValueChange={(next) => {
                                set('autoscalingTargetCpuPercent', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Target memory %"
                        hint="Average task memory as a percentage of its limit. 0 disables the memory signal."
                    >
                        <NumberField
                            integer
                            value={runtime.autoscalingTargetMemoryPercent}
                            onValueChange={(next) => {
                                set('autoscalingTargetMemoryPercent', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Cooldown (seconds)"
                        hint="Minimum time between two scale actions."
                    >
                        <NumberField
                            integer
                            value={runtime.autoscalingCooldownSeconds}
                            onValueChange={(next) => {
                                set('autoscalingCooldownSeconds', next)
                            }}
                        />
                    </Field>
                </div>
            </Panel>

            <Panel
                title="Image security scan"
                description="Scan the image this release builds, after the build and before the new version starts."
                padded
            >
                <Checkbox
                    checked={runtime.securityScanEnabled}
                    onCheckedChange={(checked) => {
                        set('securityScanEnabled', checked)
                    }}
                    label="Block a release on its image vulnerabilities"
                    description="When on, the build's image is scanned and the release is stopped if a finding reaches the threshold below. When off, no scan runs and no release is blocked. The gate does not run for a restart, rollback or preview wake: those replay an image that was already gated when it was built."
                />
                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Block at or above"
                        hint="Every severity at or above this one blocks the release. High is the default."
                    >
                        <Select
                            value={runtime.securityScanThreshold}
                            options={SECURITY_SCAN_THRESHOLD_OPTIONS}
                            onValueChange={(next) => {
                                set(
                                    'securityScanThreshold',
                                    next as RuntimeDraft['securityScanThreshold']
                                )
                            }}
                        />
                    </Field>
                    <Field
                        label="When a scanner fails"
                        hint="A scanner that cannot complete leaves the vulnerability answer incomplete."
                    >
                        <Checkbox
                            checked={runtime.securityScanFailOnScannerError}
                            onCheckedChange={(checked) => {
                                set('securityScanFailOnScannerError', checked)
                            }}
                            label="Fail the release"
                            description="On: an unusable scanner blocks the release and the error names it. Off: the release continues with a warning recorded on it, because the findings may be incomplete."
                        />
                    </Field>
                </div>
                <p className="text-muted-foreground mt-4 max-w-prose text-sm">
                    The gate reuses a scan already stored for the same image and
                    otherwise runs Trivy, Grype and Dive against the built
                    image. A release records severity counts, the threshold and
                    the scanner names; vulnerability descriptions and secret
                    values are never stored on it.
                </p>
            </Panel>

            <ImageAutoUpdatePanel
                serviceId={serviceId}
                autoUpdate={saved.imageAutoUpdate}
                enabled={runtime.imageAutoUpdateEnabled}
                intervalSeconds={runtime.imageAutoUpdateIntervalSeconds}
                error={errors.imageAutoUpdate}
                onChange={(patch) => {
                    update((current) => ({ ...current, ...patch }))
                }}
            />

            <ImageUpdateComparisonPanel serviceId={serviceId} />

            <NodeMaintenancePanel />

            <HealthCheckPanel health={saved.healthCheck} />
            <RetentionPanel retention={saved.retention} />
            <ProcessesPanel
                processes={runtime.processes}
                error={errors.processes}
                onChange={(change) => {
                    update((current) => ({
                        ...current,
                        processes: change(current.processes),
                    }))
                }}
            />
            <PortsPanel
                portMappings={saved.portMappings}
                primaryPort={saved.service.port}
            />

            <Panel
                title="Update strategy"
                description="How the next release replaces the running version."
                padded
            >
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Sequence"
                        hint="The strategy saved here is the service default; an environment override wins at deploy time."
                    >
                        <Select
                            value={runtime.strategy}
                            options={STRATEGY_OPTIONS}
                            onValueChange={(next) => {
                                set(
                                    'strategy',
                                    next as RuntimeDraft['strategy']
                                )
                            }}
                        />
                    </Field>
                    <Field
                        label="Progress deadline"
                        hint="Seconds the whole replacement may take before the release fails and rolls back."
                        error={errors.progressDeadline}
                    >
                        <NumberField
                            integer
                            value={runtime.progressDeadlineSeconds}
                            onValueChange={(next) => {
                                set('progressDeadlineSeconds', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Drain window"
                        hint="Seconds both versions stay live after the new one is healthy (blue-green)."
                        error={errors.drain}
                    >
                        <NumberField
                            integer
                            value={runtime.drainSeconds}
                            onValueChange={(next) => {
                                set('drainSeconds', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Canary observation"
                        hint="Seconds both versions stay live before the old one is retired (canary)."
                        error={errors.canaryPause}
                    >
                        <NumberField
                            integer
                            value={runtime.canaryPauseSeconds}
                            onValueChange={(next) => {
                                set('canaryPauseSeconds', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="New version weight"
                        hint="Percent of traffic sent to the new version while both are live. 1-99 splits; 100 cuts over instantly."
                        error={errors.canaryWeight}
                    >
                        <NumberField
                            integer
                            value={runtime.canaryWeight}
                            onValueChange={(next) => {
                                set('canaryWeight', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Max unavailable"
                        hint="Scheduler-backed runners may stop this many old instances at once."
                        error={errors.surge}
                    >
                        <NumberField
                            integer
                            value={runtime.maxUnavailable}
                            onValueChange={(next) => {
                                set('maxUnavailable', next)
                            }}
                        />
                    </Field>
                    <Field
                        label="Max surge"
                        hint="Scheduler-backed runners may start this many extra instances. 0 with max unavailable > 0 means stop-first."
                        error={errors.surge}
                    >
                        <NumberField
                            integer
                            value={runtime.maxSurge}
                            onValueChange={(next) => {
                                set('maxSurge', next)
                            }}
                        />
                    </Field>
                </div>
                <div className="mt-6 space-y-3">
                    <p className="text-muted-foreground text-sm">
                        Per-environment overrides. The deploy uses the target
                        environment&apos;s mode, falling back to the service
                        default.
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                        {Object.keys(runtime.environmentStrategies).map(
                            (environment) => (
                                <Field
                                    key={environment}
                                    label={
                                        environment.charAt(0).toUpperCase() +
                                        environment.slice(1)
                                    }
                                >
                                    <Select
                                        value={
                                            runtime.environmentStrategies[
                                                environment
                                            ] ?? ''
                                        }
                                        options={STRATEGY_OVERRIDE_OPTIONS}
                                        onValueChange={(next) => {
                                            set('environmentStrategies', {
                                                ...runtime.environmentStrategies,
                                                [environment]: next,
                                            })
                                        }}
                                    />
                                </Field>
                            )
                        )}
                    </div>
                </div>
            </Panel>

            <Panel
                title="Advanced scheduling"
                description="Placement, update and stop controls the scheduler applies on the next rollout. A runner without a scheduler stores them and ignores them."
                padded
            >
                <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Placement constraints"
                            hint="One per line, like node.labels.zone == eu-west. Empty means no filter; at most 20."
                            error={errors.placement}
                        >
                            <Textarea
                                mono
                                rows={4}
                                spellCheck={false}
                                placeholder={
                                    'node.labels.zone == eu-west\nnode.role != manager'
                                }
                                value={runtime.placementConstraints}
                                onChange={(event) => {
                                    set(
                                        'placementConstraints',
                                        event.target.value
                                    )
                                }}
                            />
                        </Field>
                        <Field
                            label="Spread strategy"
                            hint="Spread balances tasks across the matching nodes. Runner default keeps the engine's own packing."
                        >
                            <Select
                                value={runtime.placementStrategy}
                                options={PLACEMENT_STRATEGY_OPTIONS}
                                onValueChange={(next) => {
                                    set(
                                        'placementStrategy',
                                        next as RuntimeDraft['placementStrategy']
                                    )
                                }}
                            />
                        </Field>
                    </div>

                    {errors.update ? (
                        <InlineAlert
                            tone="danger"
                            title="Fix the update config"
                        >
                            {errors.update}
                        </InlineAlert>
                    ) : null}

                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Update parallelism"
                            hint="Tasks replaced at once. Empty uses the runner default."
                            optional
                        >
                            <NumberField
                                allowEmpty
                                integer
                                value={runtime.updateParallelism}
                                onValueChange={(next) => {
                                    set('updateParallelism', next)
                                }}
                            />
                        </Field>
                        <Field
                            label="Delay between tasks (ms)"
                            hint="Milliseconds to wait after replacing a task. Empty uses the runner default."
                            optional
                        >
                            <NumberField
                                allowEmpty
                                integer
                                value={runtime.updateDelayMs}
                                onValueChange={(next) => {
                                    set('updateDelayMs', next)
                                }}
                            />
                        </Field>
                        <Field
                            label="Monitor a new task (ms)"
                            hint="How long a replaced task must keep running before the next one moves. Empty uses the runner default."
                            optional
                        >
                            <NumberField
                                allowEmpty
                                integer
                                value={runtime.updateMonitorMs}
                                onValueChange={(next) => {
                                    set('updateMonitorMs', next)
                                }}
                            />
                        </Field>
                        <Field
                            label="Replace order"
                            hint="Whether the replacement starts before or after the old task stops."
                        >
                            <Select
                                value={runtime.updateOrder}
                                options={UPDATE_ORDER_OPTIONS}
                                onValueChange={(next) => {
                                    set(
                                        'updateOrder',
                                        next as RuntimeDraft['updateOrder']
                                    )
                                }}
                            />
                        </Field>
                        <Field
                            label="When an update fails"
                            hint="What the scheduler does after a task fails the update."
                        >
                            <Select
                                value={runtime.updateFailureAction}
                                options={UPDATE_FAILURE_ACTION_OPTIONS}
                                onValueChange={(next) => {
                                    set(
                                        'updateFailureAction',
                                        next as RuntimeDraft['updateFailureAction']
                                    )
                                }}
                            />
                        </Field>
                        <Field
                            label="Max failure ratio"
                            hint="Fraction of tasks that may fail before the action fires, from 0 to 1. Empty uses the runner default."
                            optional
                        >
                            <NumberField
                                allowEmpty
                                value={runtime.updateMaxFailureRatio}
                                onValueChange={(next) => {
                                    set('updateMaxFailureRatio', next)
                                }}
                            />
                        </Field>
                        <Field
                            label="Stop grace"
                            hint="Seconds a stopping task gets to finish requests after a stop signal, before it is killed."
                            error={errors.gracefulShutdown}
                        >
                            <NumberField
                                integer
                                value={runtime.gracefulShutdownSeconds}
                                onValueChange={(next) => {
                                    set('gracefulShutdownSeconds', next)
                                }}
                            />
                        </Field>
                    </div>

                    <Disclosure
                        title="YAML preview"
                        meta="builderConfig"
                        className="bg-background"
                    >
                        <p className="text-muted-foreground mb-2 text-sm">
                            The exact builderConfig this save sends. Read-only:
                            edit the fields above, not this preview.
                        </p>
                        <pre className="bg-muted overflow-x-auto rounded-md p-3 font-mono text-xs leading-relaxed">
                            {draftToBuilderConfigYaml(runtime)}
                        </pre>
                    </Disclosure>
                </div>
            </Panel>

            <PlacementPanel placement={placement} replicas={runtime.replicas} />

            <PersistentVolumesPanel serviceId={serviceId} />

            <Panel title="Pause or delete" padded>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-muted-foreground max-w-prose text-sm">
                        Pausing stops every instance and deleting removes the
                        service. Both live on the service overview.
                    </p>
                    <Button asChild>
                        <AppLink href={base}>Open the service overview</AppLink>
                    </Button>
                </div>
            </Panel>

            <UnsavedBar
                dirty={dirty}
                pending={save.pending}
                saveLabel="Save runtime settings"
                onSave={() => {
                    save.mutate(draftToSaveBody(runtime))
                }}
                onDiscard={discard}
                {...(errorCount > 0
                    ? {
                          blockedReason: `Fix ${String(errorCount)} ${errorCount === 1 ? 'problem' : 'problems'} to save.`,
                      }
                    : {})}
            />
        </>
    )
}

// ── auto-sleep schedule ──────────────────────────────────────────────────────

function AutoSleepScheduleFields({
    schedule,
    onChange,
}: {
    schedule: RuntimeAutoSleepScheduleDraft
    onChange: (next: RuntimeAutoSleepScheduleDraft) => void
}) {
    const toggleDay = (day: number, checked: boolean) => {
        onChange({
            ...schedule,
            days: checked
                ? [...schedule.days, day].sort((left, right) => left - right)
                : schedule.days.filter((entry) => entry !== day),
        })
    }
    return (
        <div className="grid gap-4 sm:grid-cols-2">
            <Field
                label="Timezone"
                hint="An IANA zone, such as UTC or Europe/Paris."
            >
                <TextInput
                    mono
                    autoComplete="off"
                    placeholder="Europe/Paris"
                    value={schedule.timezone}
                    onChange={(event) => {
                        onChange({
                            ...schedule,
                            timezone: event.target.value,
                        })
                    }}
                />
            </Field>
            <Field
                label="Days"
                hint="ISO weekdays: Monday is 1, Sunday is 7. An overnight window belongs to the day it starts."
                group
            >
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {WEEKDAY_OPTIONS.map((day) => (
                        <Checkbox
                            key={day.value}
                            label={day.label}
                            checked={schedule.days.includes(day.value)}
                            onCheckedChange={(checked) => {
                                toggleDay(day.value, checked)
                            }}
                        />
                    ))}
                </div>
            </Field>
            <Field label="Starts" hint="Local 24-hour time, inclusive.">
                <TextInput
                    type="time"
                    value={schedule.start}
                    onChange={(event) => {
                        onChange({ ...schedule, start: event.target.value })
                    }}
                />
            </Field>
            <Field
                label="Ends"
                hint="Local 24-hour time, exclusive. Earlier than the start means the window spans midnight."
            >
                <TextInput
                    type="time"
                    value={schedule.end}
                    onChange={(event) => {
                        onChange({ ...schedule, end: event.target.value })
                    }}
                />
            </Field>
        </div>
    )
}

// ── port (real) ──────────────────────────────────────────────────────────────

function PortPanel({
    serviceId,
    serviceName,
    port,
    open,
    onOpenChange,
}: {
    serviceId: string
    serviceName: string
    port: number | null
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    return (
        <Panel
            title="Network port"
            description="The port the service listens on inside its container."
            actions={
                <Button
                    size="sm"
                    onClick={() => {
                        onOpenChange(true)
                    }}
                >
                    Change port
                </Button>
            }
            padded
        >
            <KeyValueList
                items={[
                    {
                        label: 'Port',
                        value: port === null ? 'None' : String(port),
                        mono: port !== null,
                    },
                ]}
            />
            <PortSheet
                key={String(port)}
                open={open}
                onOpenChange={onOpenChange}
                serviceId={serviceId}
                serviceName={serviceName}
                port={port}
            />
        </Panel>
    )
}

function PortSheet({
    open,
    onOpenChange,
    serviceId,
    serviceName,
    port,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    serviceId: string
    serviceName: string
    port: number | null
}) {
    const form = useFormState({
        initial: { port: port === null ? '' : String(port) },
        rules: {
            port: [
                (value: string) =>
                    value.trim() === '' ||
                    (/^\d+$/.test(value.trim()) &&
                        Number(value) >= 1 &&
                        Number(value) <= 65535)
                        ? undefined
                        : 'Enter a port between 1 and 65535',
            ],
        },
    })
    const save = useSaveRuntime(serviceId)
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title={`Port of ${serviceName}`}
            submitLabel="Save port"
            pending={save.pending}
            submitDisabled={!form.dirty}
            onSubmit={form.submit((values) => {
                save.mutate(
                    {
                        port:
                            values.port.trim() === ''
                                ? null
                                : Number(values.port),
                    },
                    {
                        onSuccess: () => {
                            onOpenChange(false)
                        },
                    }
                )
            })}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <Field
                label="Port"
                hint="Empty means the service listens on no port."
                error={form.error('port')}
                optional
            >
                <TextInput
                    {...form.bind('port')}
                    inputMode="numeric"
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

// ── read-only service facts ──────────────────────────────────────────────────

function healthItems(
    health: ServiceRuntimeHealthCheck
): { label: string; value: string; mono?: boolean }[] {
    const items: { label: string; value: string; mono?: boolean }[] = []
    if (health.command !== null) {
        items.push({ label: 'Command', value: health.command, mono: true })
    }
    if (health.path !== null) {
        items.push({ label: 'Path', value: health.path, mono: true })
    }
    if (health.method !== null || health.scheme !== null) {
        items.push({
            label: 'Request',
            value: `${health.method ?? 'GET'} ${health.scheme ?? 'http'}`,
        })
    }
    if (health.host !== null) {
        items.push({ label: 'Host', value: health.host, mono: true })
    }
    if (health.port !== null) {
        items.push({ label: 'Port', value: String(health.port), mono: true })
    }
    if (health.intervalSeconds !== null) {
        items.push({
            label: 'Interval',
            value: `${String(health.intervalSeconds)} s`,
        })
    }
    if (health.timeoutSeconds !== null) {
        items.push({
            label: 'Timeout',
            value: `${String(health.timeoutSeconds)} s`,
        })
    }
    if (health.retries !== null) {
        items.push({ label: 'Retries', value: String(health.retries) })
    }
    if (health.startPeriodSeconds !== null) {
        items.push({
            label: 'Start period',
            value: `${String(health.startPeriodSeconds)} s`,
        })
    }
    if (health.expectedStatus !== null) {
        items.push({
            label: 'Expected status',
            value: String(health.expectedStatus),
        })
    }
    if (health.expectedText !== null) {
        items.push({
            label: 'Expected text',
            value: health.expectedText,
            mono: true,
        })
    }
    return items
}

function HealthCheckPanel({ health }: { health: ServiceRuntimeHealthCheck }) {
    const items = healthItems(health)
    return (
        <Panel
            title="Health check"
            description="How a new instance proves it is ready before traffic reaches it."
            padded
        >
            {items.length === 0 ? (
                <EmptyState
                    title="No health check configured"
                    hint="The runtime does not probe this service; a rollout waits for the container to start."
                />
            ) : (
                <KeyValueList items={items} />
            )}
        </Panel>
    )
}

function RetentionPanel({
    retention,
}: {
    retention: ServiceRuntimeOverview['retention']
}) {
    if (retention === null) {
        return (
            <Panel title="Deployment retention" padded>
                <p className="text-muted-foreground max-w-prose text-sm">
                    No retention policy is stored for this service. The runtime
                    keeps its own default number of deployments and images.
                </p>
            </Panel>
        )
    }
    const items: { label: string; value: string; mono?: boolean }[] = []
    if (retention.maxSuccessfulDeployments !== null) {
        items.push({
            label: 'Successful deployments kept',
            value: String(retention.maxSuccessfulDeployments),
        })
    }
    if (retention.maxImages !== null) {
        items.push({
            label: 'Images kept for rollback',
            value: String(retention.maxImages),
        })
    }
    if (retention.keepArtifacts !== null) {
        items.push({
            label: 'Keep build artifacts',
            value: retention.keepArtifacts ? 'Yes' : 'No',
        })
    }
    if (retention.autoCleanup !== null) {
        items.push({
            label: 'Automatic cleanup',
            value: retention.autoCleanup ? 'On' : 'Off',
        })
    }
    if (retention.cleanupSchedule !== null) {
        items.push({
            label: 'Cleanup schedule',
            value: retention.cleanupSchedule,
            mono: true,
        })
    }
    return (
        <Panel
            title="Deployment retention"
            description="What the runtime keeps after a successful release."
            padded
        >
            {items.length === 0 ? (
                <EmptyState
                    title="Retention is stored empty"
                    hint="The policy exists but records no limits, so the runtime default applies."
                />
            ) : (
                <KeyValueList items={items} />
            )}
        </Panel>
    )
}

// ── image auto-update ──────────────────────────────────────────────────────

function imageUpdateResult(action: string | null) {
    switch (action) {
        case 'updated':
            return <StatusMark tone="live" word="Updated" />
        case 'unchanged':
            return <StatusMark tone="idle" word="Unchanged" />
        case 'failed':
            return <StatusMark tone="fault" word="Failed" />
        case 'unsupported':
            return <StatusMark tone="idle" word="Unsupported" />
        default:
            return <span className="text-muted-foreground">Never checked</span>
    }
}

function ImageAutoUpdatePanel({
    serviceId,
    autoUpdate,
    enabled,
    intervalSeconds,
    error,
    onChange,
}: {
    serviceId: string
    autoUpdate: ServiceRuntimeOverview['imageAutoUpdate']
    enabled: boolean
    intervalSeconds: number
    error: string | undefined
    onChange: (
        patch: Partial<
            Pick<
                RuntimeDraft,
                'imageAutoUpdateEnabled' | 'imageAutoUpdateIntervalSeconds'
            >
        >
    ) => void
}) {
    const check = useCheckImageUpdate(serviceId)
    const { status, supported, sourceImage } = autoUpdate

    return (
        <Panel
            title="Image auto-update"
            description="Check the configured prebuilt image tag and redeploy the service when it points at a new digest."
            padded
        >
            {supported ? (
                <>
                    <Checkbox
                        checked={enabled}
                        onCheckedChange={(checked) => {
                            onChange({ imageAutoUpdateEnabled: checked })
                        }}
                        label="Update this service when its image tag moves"
                        description="The runtime resolves the tag's current digest with the registry credential already stored for it. A new digest queues a normal release without rebuilding; that release is scanned by the image security gate like any other deploy. The tag and repository never change silently."
                    />
                    <div className="mt-6 grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Check interval (seconds)"
                            hint="At least 300 seconds. A failure backs off exponentially, and a deployment already in progress is never replaced."
                            error={error}
                        >
                            <NumberField
                                integer
                                value={intervalSeconds}
                                onValueChange={(next) => {
                                    onChange({
                                        imageAutoUpdateIntervalSeconds: next,
                                    })
                                }}
                            />
                        </Field>
                        <Field
                            label="Configured image"
                            hint="Only this tag is checked. A different tag is never deployed."
                        >
                            <TextInput
                                readOnly
                                mono
                                value={sourceImage ?? ''}
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                </>
            ) : (
                <InlineAlert
                    tone="info"
                    title="Only a prebuilt container image can auto-update"
                >
                    This service deploys from a repository. The runtime records
                    the policy as unsupported and never deploys a different
                    source in its place. Image auto-update applies to services
                    whose source is a container registry image.
                </InlineAlert>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground max-w-prose text-sm">
                    {enabled
                        ? 'Checks are scheduled by the runtime and recorded on the service and the release they compared against.'
                        : 'The policy is off; no automatic check runs. Check now records what the tag currently resolves to without changing the policy.'}
                </p>
                <Button
                    size="sm"
                    variant="secondary"
                    loading={check.pending}
                    disabled={!supported}
                    onClick={() => {
                        check.mutate()
                    }}
                >
                    Check now
                </Button>
            </div>

            <KeyValueList
                className="mt-4"
                items={[
                    {
                        label: 'Last check',
                        value:
                            status.lastCheckedAt === null ? null : (
                                <Time value={status.lastCheckedAt} />
                            ),
                    },
                    {
                        label: 'Result',
                        value: imageUpdateResult(status.lastAction),
                    },
                    {
                        label: 'Last digest',
                        value: status.lastDigest,
                        mono: true,
                    },
                    {
                        label: 'Reason',
                        value: status.reason,
                    },
                ]}
            />
        </Panel>
    )
}

function ImageUpdateComparisonPanel({ serviceId }: { serviceId: string }) {
    const comparison = useRuntimeImageUpdate(serviceId)
    const data = comparison.data
    const lines = data === undefined ? null : imageUpdateLines(data)

    return (
        <Panel
            title="Image comparison"
            description="The configured image tag resolved now, against the digest the deployment in force recorded. This is a read: no deployment is queued and no status is stored."
            padded
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={comparison.isFetching}
                    onClick={() => {
                        void comparison.refetch()
                    }}
                >
                    Check again
                </Button>
            }
        >
            {comparison.isError ? (
                <ReadError
                    what="the image comparison"
                    onRetry={() => {
                        void comparison.refetch()
                    }}
                />
            ) : data === undefined || lines === null ? (
                <SkeletonCard lines={3} />
            ) : (
                <>
                    <div className="flex flex-wrap items-center gap-3">
                        <StatusMark
                            tone={imageUpdateVerdictTone(data.verdict)}
                            word={lines.verdictWord}
                        />
                        <span className="text-muted-foreground text-sm">
                            Source: {lines.sourceWord}
                        </span>
                    </div>
                    <KeyValueList
                        className="mt-4"
                        items={[
                            { label: 'Image', value: data.image, mono: true },
                            {
                                label: 'Running digest',
                                value: data.runningDigest,
                                mono: true,
                            },
                            {
                                label: 'Registry digest',
                                value: data.registryDigest,
                                mono: true,
                            },
                            {
                                label: 'Checked',
                                value: <Time value={data.checkedAt} />,
                            },
                            { label: 'Reason', value: lines.reason },
                        ]}
                    />
                </>
            )}
        </Panel>
    )
}

interface CleanupDiskLike {
    usedBytes: number
    freeBytes: number
    totalBytes: number
}

interface CleanupScopeLike {
    planned: number
    removed: number
}

interface CleanupRunLike {
    reclaimedBytes: number
    error: string | null
    diskBefore: CleanupDiskLike | null
    diskAfter: CleanupDiskLike | null
    counts: {
        builderCache: CleanupScopeLike
        images: CleanupScopeLike
        containers: CleanupScopeLike
        volumes: CleanupScopeLike
        networks: CleanupScopeLike
    }
}

interface CleanupTriggerLike {
    accepted: boolean
    reason: string | null
    run: CleanupRunLike | null
}

function diskWords(disk: CleanupDiskLike | null): string {
    if (disk === null) return 'not reported'
    return `${formatBytes(disk.usedBytes)} used of ${formatBytes(disk.totalBytes)} (${formatBytes(disk.freeBytes)} free)`
}

function NodeMaintenancePanel() {
    const images = useFleetImages({ q: '', limit: 200, offset: 0 })
    const pruneImages = usePruneImages()
    const [pruneOpen, setPruneOpen] = useState(false)
    const [pruneResult, setPruneResult] = useState<{
        deleted: number
        reclaimedBytes: number
    } | null>(null)

    const cleanupStatus = useDockerCleanupStatus()
    const runCleanup = useRunDockerCleanup()
    const [cleanupOpen, setCleanupOpen] = useState(false)
    const [previewResult, setPreviewResult] =
        useState<CleanupTriggerLike | null>(null)
    const [cleanupResult, setCleanupResult] =
        useState<CleanupTriggerLike | null>(null)

    const preview =
        images.data === undefined ? null : unusedImagePreview(images.data.items)
    const policy = cleanupStatus.data?.policy

    return (
        <Panel
            title="Node maintenance — THIS NODE"
            description="These actions act on this node's Docker engine, not on this service alone. Previews report what the engine listed; reclaimed bytes are shown only after the engine answers."
            padded
        >
            <div className="space-y-8">
                <section>
                    <h3 className="font-display text-lg font-semibold">
                        Remove unused images
                    </h3>
                    <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                        Untagged images the engine listed on this node. The size
                        shown is the sum the engine reported listing them; what
                        removal actually reclaims is reported by the engine
                        afterwards.
                    </p>
                    {images.isError ? (
                        <ReadError
                            what="this node's images"
                            onRetry={() => {
                                void images.refetch()
                            }}
                        />
                    ) : preview === null ? (
                        <SkeletonCard lines={2} />
                    ) : preview.kind === 'refused' ? (
                        <InlineAlert
                            tone="warn"
                            title="Preview refused — nothing will be removed"
                        >
                            {preview.reason} ({preview.count} unused{' '}
                            {preview.count === 1 ? 'image' : 'images'} listed.)
                        </InlineAlert>
                    ) : (
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                            <p className="text-sm">
                                {formatNumber(preview.count)} unused{' '}
                                {preview.count === 1 ? 'image' : 'images'}{' '}
                                listed, {formatBytes(preview.totalBytes)} as
                                listed by the engine.
                            </p>
                            <Button
                                variant="secondary"
                                disabled={preview.count === 0}
                                onClick={() => {
                                    setPruneOpen(true)
                                }}
                            >
                                Remove unused images…
                            </Button>
                        </div>
                    )}
                    {pruneResult !== null ? (
                        <p className="mt-3 text-sm">
                            The engine removed{' '}
                            {formatNumber(pruneResult.deleted)}{' '}
                            {pruneResult.deleted === 1 ? 'image' : 'images'};
                            reported reclaimed:{' '}
                            {formatBytes(pruneResult.reclaimedBytes)}.
                        </p>
                    ) : null}
                    <ConfirmDialog
                        open={pruneOpen}
                        onOpenChange={setPruneOpen}
                        title="Remove unused images on this node?"
                        consequence={
                            preview?.kind === 'ready'
                                ? `The engine removes the ${formatNumber(preview.count)} untagged image(s) listed above (${formatBytes(preview.totalBytes)} as listed). The bytes actually reclaimed are reported by the engine after removal; nothing is promised here.`
                                : 'The engine removes untagged images on this node and reports what it reclaimed afterwards.'
                        }
                        confirmLabel="Remove images"
                        pending={pruneImages.pending}
                        onConfirm={async () => {
                            const result = await pruneImages.mutateAsync(false)
                            setPruneResult(result)
                        }}
                    />
                </section>

                <section className="border-border border-t pt-6">
                    <h3 className="font-display text-lg font-semibold">
                        Prune builder cache
                    </h3>
                    {cleanupStatus.isError ? (
                        <ReadError
                            what="the cleanup policy on this node"
                            onRetry={() => {
                                void cleanupStatus.refetch()
                            }}
                        />
                    ) : policy === undefined ? (
                        <SkeletonCard lines={2} />
                    ) : (
                        <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                            Stored cleanup policy on this node:{' '}
                            {policy.enabled ? 'enabled' : 'disabled'}
                            {policy.dryRun
                                ? '; dry-run is on, so a run records a preview and removes nothing'
                                : ''}
                            . Scopes: builder cache{' '}
                            {policy.scopes.builderCache ? 'in' : 'out'}, images{' '}
                            {policy.scopes.images ? 'in' : 'out'}, stopped
                            containers{' '}
                            {policy.scopes.stoppedContainers ? 'in' : 'out'},
                            dangling volumes{' '}
                            {policy.scopes.danglingVolumes ? 'in' : 'out'},
                            unused networks{' '}
                            {policy.scopes.unusedNetworks ? 'in' : 'out'}. The
                            engine reports reclaimed bytes only AFTER the prune,
                            so no byte number is promised here.
                        </p>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                        <Button
                            variant="secondary"
                            loading={runCleanup.pending}
                            disabled={
                                cleanupStatus.isPending ||
                                previewResult?.accepted === true
                            }
                            onClick={() => {
                                void (async () => {
                                    const result = await runCleanup.mutateAsync(
                                        {
                                            dryRun: true,
                                        }
                                    )
                                    setPreviewResult(result)
                                })()
                            }}
                        >
                            Preview prune (dry run)
                        </Button>
                        <Button
                            disabled={previewResult?.accepted !== true}
                            onClick={() => {
                                setCleanupOpen(true)
                            }}
                        >
                            Prune builder cache…
                        </Button>
                    </div>
                    {previewResult !== null ? (
                        previewResult.accepted ? (
                            previewResult.run === null ? (
                                <p className="mt-3 text-sm">
                                    Preview accepted; the engine recorded no run
                                    to list planned counts from.
                                </p>
                            ) : (
                                <div className="mt-3 space-y-2 text-sm">
                                    <p>
                                        Planned:{' '}
                                        {formatNumber(
                                            previewResult.run.counts
                                                .builderCache.planned
                                        )}{' '}
                                        builder-cache entries,{' '}
                                        {formatNumber(
                                            previewResult.run.counts.images
                                                .planned
                                        )}{' '}
                                        images. No bytes are promised — the
                                        engine reports reclaimed bytes only
                                        after a real prune.
                                    </p>
                                    {previewResult.run.error !== null ? (
                                        <InlineAlert
                                            tone="danger"
                                            title="Preview run reported an error"
                                        >
                                            {previewResult.run.error}
                                        </InlineAlert>
                                    ) : null}
                                </div>
                            )
                        ) : (
                            <InlineAlert
                                tone="danger"
                                title="Preview refused"
                                className="mt-3"
                            >
                                {cleanupReason(previewResult.reason) ??
                                    previewResult.reason ??
                                    'The runtime declined the preview.'}
                            </InlineAlert>
                        )
                    ) : null}
                    {cleanupResult !== null ? (
                        cleanupResult.accepted ? (
                            cleanupResult.run === null ? (
                                <p className="mt-3 text-sm">
                                    The prune was accepted; the engine recorded
                                    no run to report numbers from.
                                </p>
                            ) : cleanupResult.run.error !== null ? (
                                <InlineAlert
                                    tone="danger"
                                    title="Cleanup finished with an error — partial result"
                                    className="mt-3"
                                >
                                    {cleanupResult.run.error} Reported reclaimed
                                    by the engine:{' '}
                                    {formatBytes(
                                        cleanupResult.run.reclaimedBytes
                                    )}
                                    ; builder cache removed:{' '}
                                    {formatNumber(
                                        cleanupResult.run.counts.builderCache
                                            .removed
                                    )}
                                    , images removed:{' '}
                                    {formatNumber(
                                        cleanupResult.run.counts.images.removed
                                    )}
                                    . Disk before:{' '}
                                    {diskWords(cleanupResult.run.diskBefore)};
                                    after:{' '}
                                    {diskWords(cleanupResult.run.diskAfter)}.
                                </InlineAlert>
                            ) : (
                                <div className="mt-3 space-y-1 text-sm">
                                    <p>
                                        The engine reclaimed{' '}
                                        {formatBytes(
                                            cleanupResult.run.reclaimedBytes
                                        )}
                                        . Removed — builder cache:{' '}
                                        {formatNumber(
                                            cleanupResult.run.counts
                                                .builderCache.removed
                                        )}
                                        , images:{' '}
                                        {formatNumber(
                                            cleanupResult.run.counts.images
                                                .removed
                                        )}
                                        , containers:{' '}
                                        {formatNumber(
                                            cleanupResult.run.counts.containers
                                                .removed
                                        )}
                                        , volumes:{' '}
                                        {formatNumber(
                                            cleanupResult.run.counts.volumes
                                                .removed
                                        )}
                                        , networks:{' '}
                                        {formatNumber(
                                            cleanupResult.run.counts.networks
                                                .removed
                                        )}
                                        .
                                    </p>
                                    <p>
                                        Disk before:{' '}
                                        {diskWords(
                                            cleanupResult.run.diskBefore
                                        )}
                                        ; after:{' '}
                                        {diskWords(cleanupResult.run.diskAfter)}
                                        .
                                    </p>
                                </div>
                            )
                        ) : (
                            <InlineAlert
                                tone="danger"
                                title="Prune refused"
                                className="mt-3"
                            >
                                {cleanupReason(cleanupResult.reason) ??
                                    cleanupResult.reason ??
                                    'The runtime declined the prune.'}
                            </InlineAlert>
                        )
                    ) : null}
                    <ConfirmDialog
                        open={cleanupOpen}
                        onOpenChange={setCleanupOpen}
                        title="Prune the builder cache on this node?"
                        consequence="A real cleanup run follows the stored policy's scopes on this node. The engine reports reclaimed bytes only after it runs; the preview promised no byte number."
                        confirmLabel="Prune now"
                        pending={runCleanup.pending}
                        onConfirm={async () => {
                            const result = await runCleanup.mutateAsync({
                                dryRun: false,
                            })
                            setCleanupResult(result)
                            setPreviewResult(null)
                        }}
                    />
                </section>
            </div>
        </Panel>
    )
}

// ── persistent volumes ──────────────────────────────────────────────────────

function backupTime(value: string): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function backupStatus(status: ServiceRuntimeVolumeBackup['status']) {
    if (status === 'completed') {
        return <StatusMark tone="live" word="Completed" />
    }
    if (status === 'failed') {
        return <StatusMark tone="fault" word="Failed" />
    }
    return <StatusMark tone="motion" word="Creating" />
}

function PersistentVolumesPanel({ serviceId }: { serviceId: string }) {
    const volumes = useRuntimeVolumes(serviceId)
    const backups = useRuntimeVolumeBackups(serviceId)
    const create = useCreateVolumeBackup(serviceId)
    const restore = useRestoreVolumeBackup(serviceId)
    const remove = useDeleteVolumeBackup(serviceId)
    const download = useDownloadVolumeBackup(serviceId)
    const copy = useCopyVolumeBackup(serviceId)
    const drill = useDrillVolumeBackup(serviceId)
    const [restoreTarget, setRestoreTarget] =
        useState<ServiceRuntimeVolumeBackup | null>(null)
    const [deleteTarget, setDeleteTarget] =
        useState<ServiceRuntimeVolumeBackup | null>(null)

    const volumeColumns: DataTableColumn<ServiceRuntimeVolume>[] = [
        {
            id: 'name',
            header: 'Volume',
            primary: true,
            cell: (volume) => (
                <span className="font-mono text-sm">{volume.name}</span>
            ),
        },
        {
            id: 'environment',
            header: 'Environment',
            cell: (volume) => volume.environment ?? '—',
        },
        {
            id: 'size',
            header: 'Size',
            align: 'end',
            cell: (volume) =>
                volume.sizeBytes === null ? '—' : formatBytes(volume.sizeBytes),
        },
        {
            id: 'inUse',
            header: 'In use',
            cell: (volume) =>
                volume.inUse === null ? (
                    <StatusMark tone="idle" word="Unknown" />
                ) : volume.inUse ? (
                    <StatusMark tone="motion" word="Mounted" />
                ) : (
                    <StatusMark tone="idle" word="Idle" />
                ),
        },
    ]

    const backupColumns: DataTableColumn<ServiceRuntimeVolumeBackup>[] = [
        {
            id: 'createdAt',
            header: 'Created',
            primary: true,
            cell: (backup) => backupTime(backup.createdAt),
        },
        {
            id: 'volume',
            header: 'Volume',
            cell: (backup) => (
                <span className="font-mono text-sm">{backup.volumeName}</span>
            ),
        },
        {
            id: 'size',
            header: 'Size',
            align: 'end',
            cell: (backup) => formatBytes(backup.sizeBytes),
        },
        {
            id: 'status',
            header: 'Status',
            cell: (backup) => backupStatus(backup.status),
        },
        {
            id: 'remote',
            header: 'Destination',
            cell: (backup) => {
                const primary = backupRemoteStatus(backup.remote.status)
                const secondary = backupRemoteStatus(backup.secondary.status)
                return (
                    <span className="flex flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-2">
                            <span className="text-muted-foreground text-xs">
                                Primary
                            </span>
                            <StatusMark
                                tone={primary.tone}
                                word={primary.word}
                            />
                        </span>
                        <span className="flex flex-wrap items-center gap-2">
                            <span className="text-muted-foreground text-xs">
                                Secondary
                            </span>
                            <StatusMark
                                tone={secondary.tone}
                                word={secondary.word}
                            />
                        </span>
                        {backup.source === 'remote' ? (
                            <span className="text-muted-foreground text-xs">
                                {backup.sourceDestination === 'secondary'
                                    ? 'secondary only'
                                    : 'primary only'}
                            </span>
                        ) : null}
                    </span>
                )
            },
        },
        {
            id: 'encryption',
            header: 'Encryption',
            cell: (backup) => {
                const mark = backupEncryptionStatus(backup.encryption)
                return <StatusMark tone={mark.tone} word={mark.word} />
            },
        },
        {
            id: 'drill',
            header: 'Last drill',
            hideBelow: 'md',
            cell: (backup) => {
                const mark = drillStatus(backup.lastDrill)
                const detail = drillDetail(backup.lastDrill)
                return (
                    <span className="flex flex-col gap-1">
                        <StatusMark tone={mark.tone} word={mark.word} />
                        {backup.lastDrill === null ? null : (
                            <span className="text-muted-foreground text-xs">
                                {backupTime(backup.lastDrill.finishedAt)}
                                {detail === null ? null : ` · ${detail}`}
                            </span>
                        )}
                    </span>
                )
            },
        },
    ]

    const volumeRows = volumes.data?.volumes ?? []
    const backupRows = backups.data?.backups ?? []
    const destination = backups.data?.destination ?? null
    const secondaryDestination = backups.data?.secondaryDestination ?? null
    const retentionKeep = backups.data?.retentionKeep ?? null
    const lastPrune = backups.data?.lastPrune ?? null

    return (
        <Panel
            title="Persistent volumes"
            description="Named Docker volumes this service owns, and gzip backups stored in the platform's local backup volume."
            meta={
                volumes.data
                    ? `${String(volumeRows.length)} ${volumeRows.length === 1 ? 'volume' : 'volumes'}`
                    : undefined
            }
        >
            {volumes.isError ? (
                <ReadError
                    what="the service's volumes"
                    onRetry={() => {
                        void volumes.refetch()
                    }}
                />
            ) : (
                <>
                    <DataTable
                        caption="Named volumes owned by this service"
                        rows={volumeRows}
                        getRowId={(volume) => volume.name}
                        columns={volumeColumns}
                        loading={volumes.isLoading}
                        maxHeight="none"
                        empty={
                            <EmptyState
                                title="No persistent volumes"
                                hint="This service has no named volume to back up. A volume appears here when the service deploys with volume storage or a named volume binding."
                            />
                        }
                        rowActions={(volume) => [
                            {
                                label: 'Create backup',
                                onSelect: () => {
                                    create.mutate(volume.name)
                                },
                                disabled: create.pending,
                            },
                        ]}
                        rowActionsLabel={(volume) =>
                            `Actions for ${volume.name}`
                        }
                    />
                    <div className="border-border border-t p-4">
                        <h3 className="font-display text-lg font-semibold">
                            Backups
                        </h3>
                        <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                            Each backup is a compressed copy of one volume.
                            Restoring overwrites that volume and asks for
                            confirmation first.{' '}
                            {retentionKeep === null
                                ? 'Completed backups are pruned automatically after a successful backup.'
                                : `Automatic retention keeps the newest ${String(retentionKeep)} completed ${retentionKeep === 1 ? 'backup' : 'backups'} of each volume; older completed backups are pruned after a successful backup.`}{' '}
                            You can still delete any backup manually; the delete
                            asks for confirmation.
                        </p>
                        <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                            {lastPrune === null
                                ? 'No automatic prune has run yet.'
                                : `Last prune of ${lastPrune.volumeName} ${backupTime(lastPrune.at)}: ${String(lastPrune.prunedCount)} removed${lastPrune.skippedRemoteOnlyCount > 0 ? `; ${String(lastPrune.skippedRemoteOnlyCount)} kept because only a remote copy remains` : ''}${lastPrune.failed ? `; the pass failed: ${lastPrune.error ?? 'unknown error'}` : ''}.`}
                        </p>
                        <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                            {destination?.configured
                                ? `Primary destination: s3://${destination.bucket ?? ''}/${destination.prefix ?? ''} (${destination.healthy === true ? 'healthy' : destination.healthy === false ? 'unreachable' : 'not checked'}).`
                                : destination?.misconfigured
                                  ? `Primary destination is misconfigured: ${destination.reason ?? 'check the BACKUP_S3_* variables'}. Local backups continue.`
                                  : 'Primary destination: not configured; backups stay on this node.'}
                        </p>
                        <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                            {secondaryDestination?.configured
                                ? `Secondary destination: s3://${secondaryDestination.bucket ?? ''}/${secondaryDestination.prefix ?? ''} (${secondaryDestination.healthy === true ? 'healthy' : secondaryDestination.healthy === false ? 'unreachable' : 'not checked'}).`
                                : secondaryDestination?.misconfigured
                                  ? `Secondary destination is misconfigured: ${secondaryDestination.reason ?? 'check the BACKUP_S3_SECONDARY_* variables'}. The primary is unaffected.`
                                  : 'Secondary destination: not configured.'}
                        </p>
                        <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                            Encryption:{' '}
                            {encryptionKeyStatus(
                                backups.data?.encryption ?? {
                                    configured: false,
                                    misconfigured: false,
                                    algorithm: null,
                                    reason: null,
                                }
                            )}
                            . A restore drill extracts into a scratch volume and
                            removes it; the live volume is never mounted.
                        </p>
                    </div>
                    {backups.isError ? (
                        <ReadError
                            what="the volume backups"
                            onRetry={() => {
                                void backups.refetch()
                            }}
                        />
                    ) : (
                        <DataTable
                            caption="Backups of this service's volumes"
                            rows={backupRows}
                            getRowId={(backup) => backup.id}
                            columns={backupColumns}
                            loading={backups.isLoading}
                            maxHeight="none"
                            empty={
                                <EmptyState
                                    title="No backups yet"
                                    hint="Create a backup from the volume list above. The archive lives in the platform backup volume, never inside the service volume."
                                />
                            }
                            rowActions={(backup) => {
                                const actions = [
                                    {
                                        label: 'Download',
                                        icon: <Download aria-hidden />,
                                        onSelect: () => {
                                            download.mutate(backup.id)
                                        },
                                        disabled: download.pending,
                                    },
                                    ...(backup.source === 'local' &&
                                    ((destination?.configured &&
                                        backup.remote.status !== 'ok') ||
                                        (secondaryDestination?.configured &&
                                            backup.secondary.status !== 'ok'))
                                        ? [
                                              {
                                                  label:
                                                      backup.remote.status ===
                                                          'failed' ||
                                                      backup.secondary
                                                          .status === 'failed'
                                                          ? 'Retry copy…'
                                                          : 'Copy missing copy',
                                                  icon: <Copy aria-hidden />,
                                                  onSelect: () => {
                                                      copy.mutate(backup.id)
                                                  },
                                                  disabled: copy.pending,
                                              },
                                          ]
                                        : []),
                                    {
                                        label: 'Run restore drill',
                                        icon: <ShieldCheck aria-hidden />,
                                        onSelect: () => {
                                            drill.mutate(backup.id)
                                        },
                                        disabled:
                                            backup.status !== 'completed' ||
                                            drill.pending,
                                    },
                                    {
                                        label: 'Restore…',
                                        separatorBefore: true,
                                        onSelect: () => {
                                            setRestoreTarget(backup)
                                        },
                                    },
                                    {
                                        label: 'Delete…',
                                        tone: 'danger' as const,
                                        separatorBefore: true,
                                        onSelect: () => {
                                            setDeleteTarget(backup)
                                        },
                                    },
                                ]
                                return actions
                            }}
                            rowActionsLabel={(backup) =>
                                `Actions for the backup of ${backup.volumeName}`
                            }
                        />
                    )}
                </>
            )}

            <ConfirmDialog
                open={restoreTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setRestoreTarget(null)
                }}
                title={
                    restoreTarget === null
                        ? 'Restore backup?'
                        : `Restore backup into ${restoreTarget.volumeName}?`
                }
                consequence="The backup's files are written over the volume's current contents. Files created after the backup that are not in it remain. This cannot be undone. If a running container has this volume mounted, stop it first so nothing writes during the restore."
                confirmLabel="Restore backup"
                pending={restore.pending}
                onConfirm={async () => {
                    if (restoreTarget === null) return
                    await restore.mutateAsync({
                        backupId: restoreTarget.id,
                        confirm: true,
                    })
                    setRestoreTarget(null)
                }}
            />
            <ConfirmDialog
                open={deleteTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null)
                }}
                title={
                    deleteTarget === null
                        ? 'Delete backup?'
                        : `Delete the backup of ${deleteTarget.volumeName}?`
                }
                consequence="The archive and its metadata are removed from the platform backup volume. The source volume is not changed."
                confirmLabel="Delete backup"
                pending={remove.pending}
                onConfirm={async () => {
                    if (deleteTarget === null) return
                    await remove.mutateAsync(deleteTarget.id)
                    setDeleteTarget(null)
                }}
            />
        </Panel>
    )
}

function nextProcessName(processes: readonly RuntimeProcessDraft[]): string {
    const names = new Set(processes.map((process) => process.name.trim()))
    if (
        !names.has('web') &&
        !processes.some((process) => process.role === 'web')
    ) {
        return 'web'
    }
    let index = 1
    while (names.has(`worker-${String(index)}`)) index += 1
    return `worker-${String(index)}`
}

function newProcess(
    processes: readonly RuntimeProcessDraft[]
): RuntimeProcessDraft {
    return {
        id: `process-${String(Date.now())}-${String(processes.length)}`,
        name: nextProcessName(processes),
        role: processes.some((process) => process.role === 'web')
            ? 'worker'
            : 'web',
        command: '',
        replicas: 1,
        environmentVariables: '',
        healthCheckCommand: '',
        healthCheckIntervalSeconds: null,
        healthCheckTimeoutSeconds: null,
        healthCheckRetries: null,
        healthCheckStartPeriodSeconds: null,
        cpuLimit: '',
        memoryLimit: '',
    }
}

function ProcessesPanel({
    processes,
    error,
    onChange,
}: {
    processes: RuntimeProcessDraft[]
    error: string | undefined
    onChange: (
        change: (current: RuntimeProcessDraft[]) => RuntimeProcessDraft[]
    ) => void
}) {
    const change = (id: string, patch: Partial<RuntimeProcessDraft>) => {
        onChange((current) =>
            current.map((process) =>
                process.id === id ? { ...process, ...patch } : process
            )
        )
    }
    const remove = (id: string) => {
        onChange((current) => current.filter((process) => process.id !== id))
    }

    return (
        <Panel
            title="Processes"
            description="The processes this build runs. Exactly one is the web (primary) process; the rest are workers."
            meta={`${String(processes.length)} declared`}
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                        onChange((current) => [...current, newProcess(current)])
                    }}
                >
                    <Plus aria-hidden className="size-4" />
                    Add process
                </Button>
            }
            padded
        >
            {processes.length === 0 ? (
                <EmptyState
                    title="No separate processes declared"
                    hint="The service runs one implicit process from its image command. Add a process to declare a Procfile-style list."
                />
            ) : (
                <div className="space-y-4">
                    {error === undefined ? null : (
                        <InlineAlert tone="danger" title="Fix the process list">
                            {error}
                        </InlineAlert>
                    )}
                    {processes.map((process, index) => (
                        <ProcessRow
                            key={process.id}
                            process={process}
                            index={index}
                            onChange={(patch) => {
                                change(process.id, patch)
                            }}
                            onRemove={() => {
                                remove(process.id)
                            }}
                        />
                    ))}
                </div>
            )}
        </Panel>
    )
}

function ProcessRow({
    process,
    index,
    onChange,
    onRemove,
}: {
    process: RuntimeProcessDraft
    index: number
    onChange: (patch: Partial<RuntimeProcessDraft>) => void
    onRemove: () => void
}) {
    const label =
        process.name.trim() === ''
            ? `process ${String(index + 1)}`
            : process.name
    const probe = process.healthCheckCommand.trim() !== ''
    const advanced =
        probe ||
        process.cpuLimit.trim() !== '' ||
        process.memoryLimit.trim() !== ''

    return (
        <div className="border-border rounded-lg border">
            <div className="flex flex-wrap items-end gap-3 border-b p-4">
                <Field
                    label="Name"
                    hint="Unique within the service."
                    className="min-w-40 flex-1"
                >
                    <TextInput
                        mono
                        autoComplete="off"
                        placeholder={index === 0 ? 'web' : 'worker'}
                        value={process.name}
                        onChange={(event) => {
                            onChange({ name: event.target.value })
                        }}
                    />
                </Field>
                <Field label="Role" className="w-32">
                    <Select
                        value={process.role}
                        options={[
                            { value: 'web', label: 'Web' },
                            { value: 'worker', label: 'Worker' },
                        ]}
                        onValueChange={(next) => {
                            onChange({
                                role: next === 'web' ? 'web' : 'worker',
                            })
                        }}
                    />
                </Field>
                <Field label="Replicas" className="w-28">
                    <NumberField
                        integer
                        value={process.replicas}
                        onValueChange={(next) => {
                            onChange({ replicas: next })
                        }}
                    />
                </Field>
                <IconButton
                    aria-label={`Remove process ${label}`}
                    onClick={onRemove}
                >
                    <Trash2 />
                </IconButton>
            </div>
            <div className="space-y-4 p-4">
                <Field
                    label="Command"
                    hint="Overrides the image command for this process only. Empty uses the image default."
                    optional
                >
                    <TextInput
                        mono
                        autoComplete="off"
                        placeholder="node dist/worker.js"
                        value={process.command}
                        onChange={(event) => {
                            onChange({ command: event.target.value })
                        }}
                    />
                </Field>
                <Field
                    label="Environment variables"
                    hint="One KEY=value per line. A key here overrides the service value for this process only."
                    optional
                >
                    <Textarea
                        mono
                        rows={3}
                        spellCheck={false}
                        placeholder="QUEUE_NAME=emails"
                        value={process.environmentVariables}
                        onChange={(event) => {
                            onChange({
                                environmentVariables: event.target.value,
                            })
                        }}
                    />
                </Field>
                <Disclosure
                    title="Health check and limits"
                    meta={advanced ? 'Set' : 'Defaults'}
                >
                    <div className="space-y-4">
                        <Field
                            label="Health check command"
                            hint="A shell command run inside this process's container. Empty declares no probe."
                            optional
                        >
                            <TextInput
                                mono
                                autoComplete="off"
                                placeholder="curl -fsS http://localhost:3000/health"
                                value={process.healthCheckCommand}
                                onChange={(event) => {
                                    onChange({
                                        healthCheckCommand: event.target.value,
                                    })
                                }}
                            />
                        </Field>
                        {probe ? (
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field
                                    label="Interval"
                                    hint="Seconds between probes. Empty uses the runner's default."
                                    optional
                                >
                                    <NumberField
                                        allowEmpty
                                        integer
                                        value={
                                            process.healthCheckIntervalSeconds
                                        }
                                        onValueChange={(next) => {
                                            onChange({
                                                healthCheckIntervalSeconds:
                                                    next,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label="Timeout"
                                    hint="Seconds a probe may take. Empty uses the runner's default."
                                    optional
                                >
                                    <NumberField
                                        allowEmpty
                                        integer
                                        value={
                                            process.healthCheckTimeoutSeconds
                                        }
                                        onValueChange={(next) => {
                                            onChange({
                                                healthCheckTimeoutSeconds: next,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label="Retries"
                                    hint="Failed probes before the process is marked unhealthy."
                                    optional
                                >
                                    <NumberField
                                        allowEmpty
                                        integer
                                        value={process.healthCheckRetries}
                                        onValueChange={(next) => {
                                            onChange({
                                                healthCheckRetries: next,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label="Start period"
                                    hint="Seconds a starting process gets before probes count."
                                    optional
                                >
                                    <NumberField
                                        allowEmpty
                                        integer
                                        value={
                                            process.healthCheckStartPeriodSeconds
                                        }
                                        onValueChange={(next) => {
                                            onChange({
                                                healthCheckStartPeriodSeconds:
                                                    next,
                                            })
                                        }}
                                    />
                                </Field>
                            </div>
                        ) : null}
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label="CPU limit"
                                hint="Cores, like 0.5. Empty means no per-process limit."
                                optional
                            >
                                <TextInput
                                    mono
                                    autoComplete="off"
                                    placeholder="0.5"
                                    value={process.cpuLimit}
                                    onChange={(event) => {
                                        onChange({
                                            cpuLimit: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field
                                label="Memory limit"
                                hint="Like 512m or 1g. Empty means no per-process limit."
                                optional
                            >
                                <TextInput
                                    mono
                                    autoComplete="off"
                                    placeholder="512m"
                                    value={process.memoryLimit}
                                    onChange={(event) => {
                                        onChange({
                                            memoryLimit: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                        </div>
                    </div>
                </Disclosure>
            </div>
        </div>
    )
}

function PortsPanel({
    portMappings,
    primaryPort,
}: {
    portMappings: ServiceRuntimeOverview['portMappings']
    primaryPort: number | null
}) {
    const ports = [...portMappings]
    if (
        primaryPort !== null &&
        !ports.some((mapping) => mapping.containerPort === primaryPort)
    ) {
        ports.unshift({
            name: null,
            containerPort: primaryPort,
            hostPort: null,
            protocol: 'tcp',
        })
    }
    const columns: DataTableColumn<(typeof ports)[number]>[] = [
        {
            id: 'container',
            header: 'Container port',
            primary: true,
            cell: (mapping) => (
                <span className="font-mono text-sm">
                    {mapping.containerPort}/{mapping.protocol}
                </span>
            ),
        },
        {
            id: 'host',
            header: 'Host port',
            align: 'end',
            cell: (mapping) =>
                mapping.hostPort === null ? '—' : String(mapping.hostPort),
        },
        {
            id: 'name',
            header: 'Name',
            hideBelow: 'sm',
            cell: (mapping) => mapping.name ?? '—',
        },
    ]

    return (
        <Panel
            title="Published ports"
            description="The container ports this service declares it publishes."
            meta={`${String(ports.length)} ${ports.length === 1 ? 'port' : 'ports'}`}
        >
            <DataTable
                caption="Declared ports"
                rows={ports}
                getRowId={(mapping) =>
                    `${mapping.protocol}:${String(mapping.containerPort)}`
                }
                columns={columns}
                maxHeight="none"
                empty={<EmptyState title="No ports declared" />}
            />
        </Panel>
    )
}

interface PlacementRow {
    node: ServiceRuntimePlacementNode
    matches: boolean | null
}

function PlacementPanel({
    placement,
    replicas,
}: {
    placement: ServiceRuntimePlacement
    replicas: number
}) {
    const rows: PlacementRow[] = placement.nodes.map((node) => ({
        node,
        matches: node.eligible,
    }))
    const schedulable = placement.nodes.filter(
        (node) => node.schedulable
    ).length
    const columns: DataTableColumn<PlacementRow>[] = [
        {
            id: 'node',
            header: 'Node',
            primary: true,
            cell: (row) => (
                <span className="font-mono text-sm">{row.node.name}</span>
            ),
        },
        {
            id: 'role',
            header: 'Role',
            cell: (row) => row.node.role,
        },
        {
            id: 'labels',
            header: 'Labels',
            hideBelow: 'sm',
            cell: (row) => (
                <span className="font-mono text-xs">
                    {Object.entries(row.node.labels)
                        .map(([key, value]) => `${key}=${value}`)
                        .join('  ')}
                </span>
            ),
        },
        {
            id: 'placement',
            header: 'Placement',
            cell: (row) =>
                row.matches === null ? (
                    <StatusMark tone="idle" word="Not reported" />
                ) : row.matches ? (
                    <StatusMark tone="live" word="Eligible" />
                ) : (
                    <StatusMark tone="idle" word="Excluded" />
                ),
        },
    ]

    return (
        <Panel
            title="Placement"
            description="The fleet nodes the scheduler may put this service's tasks on."
            meta={`${String(schedulable)} of ${String(placement.nodes.length)} nodes schedulable`}
        >
            <div className="space-y-4 p-4">
                <p className="text-muted-foreground text-sm">
                    {placement.constraints.length === 0
                        ? 'No placement constraints are saved, so every schedulable node is a candidate.'
                        : `Tasks may run only on nodes matching ${String(placement.constraints.length)} saved ${placement.constraints.length === 1 ? 'constraint' : 'constraints'}.`}{' '}
                    Eligibility is computed from the labels the fleet reports; a
                    constraint the fleet cannot evaluate is shown as not
                    reported instead of guessing.
                </p>
                {placement.constraints.length > 0 ? (
                    <ul className="space-y-1 font-mono text-xs">
                        {placement.constraints.map((constraint, index) => (
                            <li key={`${String(index)}:${constraint}`}>
                                {constraint}
                            </li>
                        ))}
                    </ul>
                ) : null}
                {placement.notChecked.includes('nodes') ? (
                    <InlineAlert
                        tone="danger"
                        title="The node inventory could not be read"
                    >
                        Try again; the fleet did not answer this read.
                    </InlineAlert>
                ) : null}
                {placement.denied.includes('nodes') ? (
                    <InlineAlert
                        tone="danger"
                        title="This account may not read the fleet"
                    >
                        Ask an administrator for node read access.
                    </InlineAlert>
                ) : null}
                {replicas === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No replicas are requested, so nothing is placed even
                        where nodes are schedulable.
                    </p>
                ) : null}
            </div>
            <DataTable
                caption="Nodes and whether they can run this service"
                rows={rows}
                getRowId={(row) => row.node.id}
                columns={columns}
                maxHeight="none"
                empty={
                    <EmptyState
                        title="No nodes registered"
                        hint="Add a node under Fleet to place services on it."
                    />
                }
            />
        </Panel>
    )
}
