'use client'

import {
    Button,
    Checkbox,
    Disclosure,
    Field,
    SegmentedControl,
    Select,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { TIMEZONES } from '../models/rules'
import {
    RUNNER_ENGINES,
    RUNNER_KINDS,
    runnerSupports,
    type HealthProbe,
    type RestartPolicy,
    type RunnerDecl,
    type RunnerEngine,
    type RunnerKind,
    type RunnerVolume,
    type StopSignal,
} from '../models/runner'
import {
    isDynamic,
    resolveValue,
    valueProblems,
    type VariableContext,
} from '../models/variables'

function asKind(value: string, fallback: RunnerKind): RunnerKind {
    return (
        RUNNER_KINDS.find((entry) => entry.value === value)?.value ?? fallback
    )
}
function asEngine(value: string): RunnerEngine {
    return value === 'docker' || value === 'swarm' ? value : 'auto'
}
function asRestart(value: string): RestartPolicy {
    return value === 'always' || value === 'never' ? value : 'on-failure'
}
function asSignal(value: string): StopSignal {
    return value === 'SIGINT' || value === 'SIGQUIT' ? value : 'SIGTERM'
}
function asProbe(value: string): HealthProbe['type'] {
    return value === 'http' || value === 'tcp' || value === 'exec'
        ? value
        : 'none'
}
function whole(text: string): number {
    const trimmed = text.trim()
    return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
}
function linesOf(text: string): string[] {
    return text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
}
function asNetwork(value: string): NonNullable<RunnerDecl['networkMode']> {
    return value === 'host' ||
        value === 'none' ||
        value === 'bridge' ||
        value === 'overlay'
        ? value
        : 'default'
}
function asPid(value: string): NonNullable<RunnerDecl['pidMode']> {
    return value === 'host' ? 'host' : 'private'
}

const FIRST_PORT = '__first_port__'

/**
 * How the image is executed. The kind decides which of the rest exist: a function has no restart
 * policy or volume, a scheduled run has no health probe, a static server has no command. The
 * fields that do not apply are not hidden behind a toggle; they are absent, so what is on screen
 * is exactly what the runner will do.
 */
export function RunnerEditor({
    runner,
    onChange,
    commandHint,
    commandPlaceholder,
    ports = [],
    context,
}: {
    runner: RunnerDecl
    onChange: (next: RunnerDecl) => void
    commandHint: string
    commandPlaceholder: string
    /** The component's ports, for the health probe's port. */
    ports?: readonly { number: number; name: string }[]
    /** The values a run will see, for the command preview. */
    context?: VariableContext
}) {
    const support = runnerSupports(runner.kind)
    const set = (patch: Partial<RunnerDecl>) => {
        onChange({ ...runner, ...patch })
    }
    const setHealth = (patch: Partial<HealthProbe>) => {
        onChange({ ...runner, health: { ...runner.health, ...patch } })
    }
    const setVolume = (index: number, patch: Partial<RunnerVolume>) => {
        onChange({
            ...runner,
            volumes: runner.volumes.map((volume, at) =>
                at === index ? { ...volume, ...patch } : volume
            ),
        })
    }
    const setSysctl = (
        index: number,
        patch: Partial<{ key: string; value: string }>
    ) => {
        onChange({
            ...runner,
            sysctls: (runner.sysctls ?? []).map((entry, at) =>
                at === index ? { ...entry, ...patch } : entry
            ),
        })
    }
    const setUlimit = (
        index: number,
        patch: Partial<{ name: string; soft: number; hard: number }>
    ) => {
        onChange({
            ...runner,
            ulimits: (runner.ulimits ?? []).map((entry, at) =>
                at === index ? { ...entry, ...patch } : entry
            ),
        })
    }
    const setDevice = (
        index: number,
        patch: Partial<{ path: string; permissions: string }>
    ) => {
        onChange({
            ...runner,
            devices: (runner.devices ?? []).map((entry, at) =>
                at === index ? { ...entry, ...patch } : entry
            ),
        })
    }
    const setLabel = (previous: string, key: string, value: string) => {
        const next: Record<string, string> = {}
        for (const [entryKey, entryValue] of Object.entries(
            runner.labels ?? {}
        )) {
            if (entryKey === previous) {
                if (key.trim() !== '') next[key] = value
            } else {
                next[entryKey] = entryValue
            }
        }
        onChange({ ...runner, labels: next })
    }
    const labels = Object.entries(runner.labels ?? {})
    const sysctls = runner.sysctls ?? []
    const ulimits = runner.ulimits ?? []
    const devices = runner.devices ?? []
    const kindHint = RUNNER_KINDS.find(
        (entry) => entry.value === runner.kind
    )?.hint
    const commandProblems = valueProblems(runner.command)
    const commandPreview = isDynamic(runner.command)
        ? resolveValue(runner.command, context?.values ?? {}).text
        : null
    const advanced = [
        runner.networkMode !== undefined && runner.networkMode !== 'default'
            ? `network ${runner.networkMode}`
            : null,
        runner.pidMode === 'host' ? 'host PID' : null,
        runner.init === true ? 'init' : null,
        labels.length > 0 ? `${String(labels.length)} labels` : null,
        sysctls.length > 0 ? `${String(sysctls.length)} sysctls` : null,
        ulimits.length > 0 ? `${String(ulimits.length)} ulimits` : null,
        devices.length > 0 ? `${String(devices.length)} devices` : null,
    ]
        .filter((entry): entry is string => entry !== null)
        .join(', ')

    return (
        <div className="space-y-5">
            <Field label="Runs as" hint={kindHint}>
                <Select
                    value={runner.kind}
                    onValueChange={(next) => {
                        set({ kind: asKind(next, runner.kind) })
                    }}
                    options={RUNNER_KINDS.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                        description: entry.hint,
                    }))}
                />
            </Field>

            <Field
                label="Orchestrated by"
                hint={
                    RUNNER_ENGINES.find(
                        (entry) => entry.value === runner.engine
                    )?.hint
                }
            >
                <Select
                    value={runner.engine}
                    onValueChange={(next) => {
                        set({ engine: asEngine(next) })
                    }}
                    options={RUNNER_ENGINES.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                        description: entry.hint,
                    }))}
                />
            </Field>

            {support.command ? (
                <div className="space-y-4">
                    <Field
                        label="Command"
                        hint={commandHint}
                        optional={
                            runner.kind !== 'schedule' && runner.kind !== 'job'
                        }
                        required={
                            runner.kind === 'schedule' || runner.kind === 'job'
                        }
                    >
                        <div className="space-y-1">
                            <TextInput
                                value={runner.command}
                                onChange={(event) => {
                                    set({ command: event.target.value })
                                }}
                                placeholder={commandPlaceholder}
                                mono
                                autoComplete="off"
                            />
                            {commandPreview !== null ? (
                                <p className="text-muted-foreground text-xs">
                                    Runs{' '}
                                    <span className="text-foreground font-mono">
                                        {commandPreview}
                                    </span>{' '}
                                    (example values)
                                </p>
                            ) : null}
                            {commandProblems.map((problem) => (
                                <p
                                    key={problem}
                                    className="text-destructive text-xs"
                                >
                                    {problem}
                                </p>
                            ))}
                        </div>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field
                            label="Entrypoint"
                            hint="Replaces the image’s own."
                            optional
                        >
                            <TextInput
                                value={runner.entrypoint}
                                onChange={(event) => {
                                    set({ entrypoint: event.target.value })
                                }}
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="Working folder" optional>
                            <TextInput
                                value={runner.workingDir}
                                onChange={(event) => {
                                    set({
                                        workingDir: event.target.value.trim(),
                                    })
                                }}
                                placeholder="/app"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                        <Field label="User" hint="Name or id." optional>
                            <TextInput
                                value={runner.user}
                                onChange={(event) => {
                                    set({ user: event.target.value.trim() })
                                }}
                                placeholder="1000"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                </div>
            ) : null}

            {runner.kind === 'schedule' ? (
                <div className="grid gap-4 sm:grid-cols-[1fr_minmax(0,10rem)_minmax(0,12rem)]">
                    <Field
                        label="Schedule"
                        hint="Five fields: minute, hour, day of month, month, weekday."
                        required
                    >
                        <TextInput
                            value={runner.schedule ?? ''}
                            onChange={(event) => {
                                set({ schedule: event.target.value })
                            }}
                            placeholder="0 3 * * *"
                            mono
                            autoComplete="off"
                        />
                    </Field>
                    <Field label="Time zone">
                        <Select
                            value={runner.timezone ?? 'UTC'}
                            onValueChange={(next) => {
                                set({ timezone: next })
                            }}
                            options={TIMEZONES.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                        />
                    </Field>
                    <Field label="If the last run is still going">
                        <Select
                            value={runner.scheduleOverlap ?? 'skip'}
                            onValueChange={(next) => {
                                set({
                                    scheduleOverlap:
                                        next === 'allow' || next === 'replace'
                                            ? next
                                            : 'skip',
                                })
                            }}
                            options={[
                                { value: 'skip', label: 'Skip this run' },
                                {
                                    value: 'allow',
                                    label: 'Run another alongside',
                                },
                                { value: 'replace', label: 'Stop the old one' },
                            ]}
                        />
                    </Field>
                </div>
            ) : null}

            {runner.kind === 'job' ? (
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Retries" hint="0 means no retry." optional>
                        <TextInput
                            value={String(runner.jobRetries ?? 0)}
                            onChange={(event) => {
                                set({ jobRetries: whole(event.target.value) })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                    <Field
                        label="Stop after (s)"
                        hint="0 means no limit."
                        optional
                    >
                        <TextInput
                            value={String(runner.jobTimeoutSeconds ?? 0)}
                            onChange={(event) => {
                                set({
                                    jobTimeoutSeconds: whole(
                                        event.target.value
                                    ),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                    <Field
                        label="Keep a finished copy (s)"
                        hint="0 deletes it at once."
                        optional
                    >
                        <TextInput
                            value={String(runner.jobTtlSeconds ?? 0)}
                            onChange={(event) => {
                                set({
                                    jobTtlSeconds: whole(event.target.value),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                </div>
            ) : null}

            {runner.kind === 'function' ? (
                <div className="grid gap-4 sm:grid-cols-4">
                    <Field label="Requests at once per copy">
                        <TextInput
                            value={String(runner.functionConcurrency ?? 10)}
                            onChange={(event) => {
                                set({
                                    functionConcurrency: whole(
                                        event.target.value
                                    ),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                    <Field label="Most copies">
                        <TextInput
                            value={String(runner.functionMaxInstances ?? 20)}
                            onChange={(event) => {
                                set({
                                    functionMaxInstances: whole(
                                        event.target.value
                                    ),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                    <Field label="Stop after idle (s)">
                        <TextInput
                            value={String(runner.functionIdleSeconds ?? 300)}
                            onChange={(event) => {
                                set({
                                    functionIdleSeconds: whole(
                                        event.target.value
                                    ),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                    <Field label="Longest request (s)">
                        <TextInput
                            value={String(runner.functionTimeoutSeconds ?? 60)}
                            onChange={(event) => {
                                set({
                                    functionTimeoutSeconds: whole(
                                        event.target.value
                                    ),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                </div>
            ) : null}

            {support.health ? (
                <div className="space-y-3">
                    <Field
                        label="Health check"
                        hint="How the platform decides a copy is ready for traffic and still well."
                        group
                    >
                        <SegmentedControl
                            aria-label="Health check"
                            value={runner.health.type}
                            onValueChange={(next) => {
                                setHealth({ type: asProbe(next) })
                            }}
                            options={[
                                { value: 'none', label: 'None' },
                                { value: 'http', label: 'HTTP' },
                                { value: 'tcp', label: 'Port open' },
                                { value: 'exec', label: 'Command' },
                            ]}
                        />
                    </Field>
                    {runner.health.type === 'http' ||
                    runner.health.type === 'tcp' ? (
                        <div className="grid gap-4 sm:grid-cols-3">
                            <Field
                                label="Port"
                                hint="Empty uses the first port of the component."
                                optional
                            >
                                {ports.length > 0 ? (
                                    <Select
                                        value={
                                            runner.health.port === null
                                                ? FIRST_PORT
                                                : String(runner.health.port)
                                        }
                                        onValueChange={(next) => {
                                            setHealth({
                                                port:
                                                    next === FIRST_PORT
                                                        ? null
                                                        : Number(next),
                                            })
                                        }}
                                        options={[
                                            {
                                                value: FIRST_PORT,
                                                label: 'The first port',
                                            },
                                            ...ports.map((port) => ({
                                                value: String(port.number),
                                                label: `${port.name} ${String(port.number)}`,
                                            })),
                                        ]}
                                    />
                                ) : (
                                    <TextInput
                                        value={
                                            runner.health.port === null
                                                ? ''
                                                : String(runner.health.port)
                                        }
                                        onChange={(event) => {
                                            setHealth({
                                                port:
                                                    event.target.value.trim() ===
                                                    ''
                                                        ? null
                                                        : whole(
                                                              event.target.value
                                                          ),
                                            })
                                        }}
                                        inputMode="numeric"
                                        mono
                                    />
                                )}
                            </Field>
                            {runner.health.type === 'http' ? (
                                <>
                                    <Field label="Scheme">
                                        <Select
                                            value={runner.health.scheme}
                                            onValueChange={(next) => {
                                                setHealth({
                                                    scheme:
                                                        next === 'https'
                                                            ? 'https'
                                                            : 'http',
                                                })
                                            }}
                                            options={[
                                                {
                                                    value: 'http',
                                                    label: 'HTTP',
                                                },
                                                {
                                                    value: 'https',
                                                    label: 'HTTPS',
                                                },
                                            ]}
                                        />
                                    </Field>
                                    <Field label="Method">
                                        <Select
                                            value={runner.health.method}
                                            onValueChange={(next) => {
                                                setHealth({
                                                    method:
                                                        next === 'HEAD'
                                                            ? 'HEAD'
                                                            : 'GET',
                                                })
                                            }}
                                            options={[
                                                { value: 'GET', label: 'GET' },
                                                {
                                                    value: 'HEAD',
                                                    label: 'HEAD',
                                                },
                                            ]}
                                        />
                                    </Field>
                                </>
                            ) : null}
                        </div>
                    ) : null}
                    {runner.health.type === 'http' ? (
                        <Field
                            label="Path"
                            hint="Answers 200 when the copy is healthy."
                            required
                        >
                            <TextInput
                                value={runner.health.path}
                                onChange={(event) => {
                                    setHealth({
                                        path: event.target.value.trim(),
                                    })
                                }}
                                placeholder="/health"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                    {runner.health.type === 'exec' ? (
                        <Field
                            label="Command"
                            hint="Exits 0 when the copy is healthy."
                            required
                        >
                            <TextInput
                                value={runner.health.command}
                                onChange={(event) => {
                                    setHealth({ command: event.target.value })
                                }}
                                placeholder="pg_isready -U postgres"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                    {runner.health.type !== 'none' ? (
                        <div className="grid gap-4 sm:grid-cols-5">
                            <Field label="Every (s)">
                                <TextInput
                                    value={String(
                                        runner.health.intervalSeconds
                                    )}
                                    onChange={(event) => {
                                        setHealth({
                                            intervalSeconds: whole(
                                                event.target.value
                                            ),
                                        })
                                    }}
                                    inputMode="numeric"
                                    mono
                                />
                            </Field>
                            <Field label="Wait up to (s)">
                                <TextInput
                                    value={String(runner.health.timeoutSeconds)}
                                    onChange={(event) => {
                                        setHealth({
                                            timeoutSeconds: whole(
                                                event.target.value
                                            ),
                                        })
                                    }}
                                    inputMode="numeric"
                                    mono
                                />
                            </Field>
                            <Field label="Failures allowed">
                                <TextInput
                                    value={String(
                                        runner.health.failureThreshold
                                    )}
                                    onChange={(event) => {
                                        setHealth({
                                            failureThreshold: whole(
                                                event.target.value
                                            ),
                                        })
                                    }}
                                    inputMode="numeric"
                                    mono
                                />
                            </Field>
                            <Field
                                label="Successes needed"
                                hint="Before a copy is ready."
                            >
                                <TextInput
                                    value={String(
                                        runner.health.successThreshold
                                    )}
                                    onChange={(event) => {
                                        setHealth({
                                            successThreshold: whole(
                                                event.target.value
                                            ),
                                        })
                                    }}
                                    inputMode="numeric"
                                    mono
                                />
                            </Field>
                            <Field
                                label="Start time (s)"
                                hint="Failures do not count yet."
                            >
                                <TextInput
                                    value={String(
                                        runner.health.startPeriodSeconds
                                    )}
                                    onChange={(event) => {
                                        setHealth({
                                            startPeriodSeconds: whole(
                                                event.target.value
                                            ),
                                        })
                                    }}
                                    inputMode="numeric"
                                    mono
                                />
                            </Field>
                        </div>
                    ) : null}
                </div>
            ) : null}

            {support.restart || support.stop ? (
                <div className="grid gap-4 sm:grid-cols-3">
                    {support.restart ? (
                        <Field label="If it exits">
                            <Select
                                value={runner.restart}
                                onValueChange={(next) => {
                                    set({ restart: asRestart(next) })
                                }}
                                options={[
                                    {
                                        value: 'on-failure',
                                        label: 'Restart after a crash',
                                    },
                                    {
                                        value: 'always',
                                        label: 'Always restart',
                                    },
                                    {
                                        value: 'never',
                                        label: 'Leave it stopped',
                                    },
                                ]}
                            />
                        </Field>
                    ) : null}
                    {support.stop ? (
                        <>
                            <Field label="Stopped with">
                                <Select
                                    value={runner.stopSignal}
                                    onValueChange={(next) => {
                                        set({ stopSignal: asSignal(next) })
                                    }}
                                    options={[
                                        { value: 'SIGTERM', label: 'SIGTERM' },
                                        { value: 'SIGINT', label: 'SIGINT' },
                                        { value: 'SIGQUIT', label: 'SIGQUIT' },
                                    ]}
                                />
                            </Field>
                            <Field
                                label="Time to finish (s)"
                                hint="Then it is killed."
                            >
                                <TextInput
                                    value={String(runner.graceSeconds)}
                                    onChange={(event) => {
                                        set({
                                            graceSeconds: whole(
                                                event.target.value
                                            ),
                                        })
                                    }}
                                    inputMode="numeric"
                                    mono
                                />
                            </Field>
                        </>
                    ) : null}
                </div>
            ) : null}

            {support.restart ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Restart attempts"
                        hint="0 uses the platform’s default."
                        optional
                    >
                        <TextInput
                            value={String(runner.restartAttempts ?? 0)}
                            onChange={(event) => {
                                set({
                                    restartAttempts: whole(event.target.value),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                    <Field
                        label="Backoff between restarts (s)"
                        hint="0 uses the platform’s default."
                        optional
                    >
                        <TextInput
                            value={String(runner.restartBackoffSeconds ?? 0)}
                            onChange={(event) => {
                                set({
                                    restartBackoffSeconds: whole(
                                        event.target.value
                                    ),
                                })
                            }}
                            inputMode="numeric"
                            mono
                        />
                    </Field>
                </div>
            ) : null}
            {support.volumes ? (
                <Field
                    label="Volumes"
                    hint="Folders that outlive a copy, or scratch space that goes with it."
                    optional
                    group
                >
                    <div className="space-y-2">
                        {runner.volumes.map((volume, index) => (
                            <div
                                key={index}
                                className="grid items-end gap-2 sm:grid-cols-[1fr_7rem_auto_auto]"
                            >
                                <TextInput
                                    value={volume.mountPath}
                                    onChange={(event) => {
                                        setVolume(index, {
                                            mountPath:
                                                event.target.value.trim(),
                                        })
                                    }}
                                    placeholder="/data"
                                    mono
                                    aria-label={`Path of volume ${String(index + 1)}`}
                                    autoComplete="off"
                                />
                                <TextInput
                                    value={String(volume.sizeGiB)}
                                    onChange={(event) => {
                                        setVolume(index, {
                                            sizeGiB: whole(event.target.value),
                                        })
                                    }}
                                    inputMode="numeric"
                                    mono
                                    aria-label={`Size in GiB of volume ${String(index + 1)}`}
                                />
                                <Checkbox
                                    checked={volume.persistent}
                                    onCheckedChange={(checked) => {
                                        setVolume(index, {
                                            persistent: checked,
                                        })
                                    }}
                                    label="Keep"
                                />
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    onClick={() => {
                                        onChange({
                                            ...runner,
                                            volumes: runner.volumes.filter(
                                                (_, at) => at !== index
                                            ),
                                        })
                                    }}
                                >
                                    Remove
                                </Button>
                            </div>
                        ))}
                        <Button
                            size="sm"
                            onClick={() => {
                                onChange({
                                    ...runner,
                                    volumes: [
                                        ...runner.volumes,
                                        {
                                            mountPath:
                                                runner.volumes.length === 0
                                                    ? '/data'
                                                    : `/data${String(runner.volumes.length + 1)}`,
                                            sizeGiB: 10,
                                            persistent: true,
                                        },
                                    ],
                                })
                            }}
                        >
                            Add a volume
                        </Button>
                    </div>
                </Field>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="CPU limit"
                    hint="Cores, like 0.5 or 2. Empty is the platform default."
                    optional
                >
                    <TextInput
                        value={runner.cpu}
                        onChange={(event) => {
                            set({ cpu: event.target.value.trim() })
                        }}
                        mono
                        autoComplete="off"
                    />
                </Field>
                <Field label="Memory limit" hint="Like 512m or 1g." optional>
                    <TextInput
                        value={runner.memory}
                        onChange={(event) => {
                            set({ memory: event.target.value.trim() })
                        }}
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Disclosure
                title="Advanced runtime"
                meta={advanced === '' ? 'Defaults' : advanced}
            >
                <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Network"
                            hint="Host shares the node's network stack; it loses isolation."
                        >
                            <Select
                                value={runner.networkMode ?? 'default'}
                                onValueChange={(next) => {
                                    set({ networkMode: asNetwork(next) })
                                }}
                                options={[
                                    {
                                        value: 'default',
                                        label: 'The platform’s network',
                                    },
                                    { value: 'bridge', label: 'Bridge' },
                                    {
                                        value: 'overlay',
                                        label: 'Overlay (Swarm)',
                                    },
                                    { value: 'host', label: 'Host' },
                                    { value: 'none', label: 'None' },
                                ]}
                            />
                        </Field>
                        <Field
                            label="PID namespace"
                            hint="Host sees and can signal every process on the node."
                        >
                            <Select
                                value={runner.pidMode ?? 'private'}
                                onValueChange={(next) => {
                                    set({ pidMode: asPid(next) })
                                }}
                                options={[
                                    { value: 'private', label: 'Private' },
                                    { value: 'host', label: 'Host' },
                                ]}
                            />
                        </Field>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3">
                        <Checkbox
                            checked={runner.init ?? false}
                            onCheckedChange={(checked) => {
                                set({ init: checked })
                            }}
                            label="Run an init process"
                            description="Reaps zombies and forwards signals."
                        />
                        <Checkbox
                            checked={runner.tty ?? false}
                            onCheckedChange={(checked) => {
                                set({ tty: checked })
                            }}
                            label="Allocate a TTY"
                            description="For an image that expects a terminal."
                        />
                        <Checkbox
                            checked={runner.stdinOpen ?? false}
                            onCheckedChange={(checked) => {
                                set({ stdinOpen: checked })
                            }}
                            label="Keep stdin open"
                            description="The process never sees end-of-input."
                        />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="DNS servers"
                            hint="One address per line. Empty uses the node's resolvers."
                            optional
                        >
                            <Textarea
                                value={(runner.dns ?? []).join('\n')}
                                onChange={(event) => {
                                    set({ dns: linesOf(event.target.value) })
                                }}
                                rows={2}
                                placeholder={'1.1.1.1\n8.8.8.8'}
                                className="font-mono"
                            />
                        </Field>
                        <Field
                            label="Extra hosts"
                            hint="host:ip, one per line. Added to /etc/hosts."
                            optional
                        >
                            <Textarea
                                value={(runner.extraHosts ?? []).join('\n')}
                                onChange={(event) => {
                                    set({
                                        extraHosts: linesOf(event.target.value),
                                    })
                                }}
                                rows={2}
                                placeholder="db:10.0.0.12"
                                className="font-mono"
                            />
                        </Field>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Add Linux capabilities"
                            hint="One per line, such as NET_ADMIN."
                            optional
                        >
                            <Textarea
                                value={(runner.capAdd ?? []).join('\n')}
                                onChange={(event) => {
                                    set({ capAdd: linesOf(event.target.value) })
                                }}
                                rows={2}
                                placeholder="NET_ADMIN"
                                className="font-mono"
                            />
                        </Field>
                        <Field
                            label="Drop capabilities"
                            hint="One per line. Empty keeps the runtime's default set."
                            optional
                        >
                            <Textarea
                                value={(runner.capDrop ?? []).join('\n')}
                                onChange={(event) => {
                                    set({
                                        capDrop: linesOf(event.target.value),
                                    })
                                }}
                                rows={2}
                                placeholder="ALL"
                                className="font-mono"
                            />
                        </Field>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Security options"
                            hint="One per line, passed to the runtime as-is."
                            optional
                        >
                            <Textarea
                                value={(runner.securityOpts ?? []).join('\n')}
                                onChange={(event) => {
                                    set({
                                        securityOpts: linesOf(
                                            event.target.value
                                        ),
                                    })
                                }}
                                rows={2}
                                placeholder="no-new-privileges"
                                className="font-mono"
                            />
                        </Field>
                        <Field
                            label="Temporary filesystems"
                            hint="In-memory mounts, one path per line."
                            optional
                        >
                            <Textarea
                                value={(runner.tmpfs ?? []).join('\n')}
                                onChange={(event) => {
                                    set({ tmpfs: linesOf(event.target.value) })
                                }}
                                rows={2}
                                placeholder="/tmp"
                                className="font-mono"
                            />
                        </Field>
                    </div>

                    <Field
                        label="Labels"
                        hint="Metadata on the container: a cost centre, a team, a policy selector."
                        optional
                        group
                    >
                        <div className="space-y-2">
                            {labels.map(([key, value], index) => (
                                <div
                                    key={index}
                                    className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
                                >
                                    <TextInput
                                        value={key}
                                        onChange={(event) => {
                                            setLabel(
                                                key,
                                                event.target.value,
                                                value
                                            )
                                        }}
                                        placeholder="team"
                                        mono
                                        aria-label={`Name of label ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <TextInput
                                        value={value}
                                        onChange={(event) => {
                                            setLabel(
                                                key,
                                                key,
                                                event.target.value
                                            )
                                        }}
                                        placeholder="platform"
                                        mono
                                        aria-label={`Value of label ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            setLabel(key, '', '')
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </div>
                            ))}
                            <Button
                                size="sm"
                                onClick={() => {
                                    set({
                                        labels: {
                                            ...runner.labels,
                                            [`label${String(labels.length + 1)}`]:
                                                '',
                                        },
                                    })
                                }}
                            >
                                Add a label
                            </Button>
                        </div>
                    </Field>

                    <Field
                        label="Sysctls"
                        hint="Kernel settings for this container, such as net.core.somaxconn."
                        optional
                        group
                    >
                        <div className="space-y-2">
                            {sysctls.map((entry, index) => (
                                <div
                                    key={index}
                                    className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
                                >
                                    <TextInput
                                        value={entry.key}
                                        onChange={(event) => {
                                            setSysctl(index, {
                                                key: event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="net.core.somaxconn"
                                        mono
                                        aria-label={`Name of sysctl ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <TextInput
                                        value={entry.value}
                                        onChange={(event) => {
                                            setSysctl(index, {
                                                value: event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="1024"
                                        mono
                                        aria-label={`Value of sysctl ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            onChange({
                                                ...runner,
                                                sysctls: sysctls.filter(
                                                    (_, at) => at !== index
                                                ),
                                            })
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </div>
                            ))}
                            <Button
                                size="sm"
                                onClick={() => {
                                    onChange({
                                        ...runner,
                                        sysctls: [
                                            ...sysctls,
                                            { key: '', value: '' },
                                        ],
                                    })
                                }}
                            >
                                Add a sysctl
                            </Button>
                        </div>
                    </Field>

                    <Field
                        label="Resource ulimits"
                        hint="Advanced limits the runtime applies to the process."
                        optional
                        group
                    >
                        <div className="space-y-2">
                            {ulimits.map((entry, index) => (
                                <div
                                    key={index}
                                    className="grid gap-2 sm:grid-cols-[1fr_6rem_6rem_auto]"
                                >
                                    <TextInput
                                        value={entry.name}
                                        onChange={(event) => {
                                            setUlimit(index, {
                                                name: event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="nofile"
                                        mono
                                        aria-label={`Name of ulimit ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <TextInput
                                        value={String(entry.soft)}
                                        onChange={(event) => {
                                            setUlimit(index, {
                                                soft: whole(event.target.value),
                                            })
                                        }}
                                        inputMode="numeric"
                                        mono
                                        aria-label={`Soft limit ${String(index + 1)}`}
                                    />
                                    <TextInput
                                        value={String(entry.hard)}
                                        onChange={(event) => {
                                            setUlimit(index, {
                                                hard: whole(event.target.value),
                                            })
                                        }}
                                        inputMode="numeric"
                                        mono
                                        aria-label={`Hard limit ${String(index + 1)}`}
                                    />
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            onChange({
                                                ...runner,
                                                ulimits: ulimits.filter(
                                                    (_, at) => at !== index
                                                ),
                                            })
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </div>
                            ))}
                            <Button
                                size="sm"
                                onClick={() => {
                                    onChange({
                                        ...runner,
                                        ulimits: [
                                            ...ulimits,
                                            {
                                                name: 'nofile',
                                                soft: 1024,
                                                hard: 4096,
                                            },
                                        ],
                                    })
                                }}
                            >
                                Add a ulimit
                            </Button>
                        </div>
                    </Field>

                    <Field
                        label="Host devices"
                        hint="Pass a device through, such as /dev/fuse. Rarely needed."
                        optional
                        group
                    >
                        <div className="space-y-2">
                            {devices.map((entry, index) => (
                                <div
                                    key={index}
                                    className="grid gap-2 sm:grid-cols-[1fr_6rem_auto]"
                                >
                                    <TextInput
                                        value={entry.path}
                                        onChange={(event) => {
                                            setDevice(index, {
                                                path: event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="/dev/fuse"
                                        mono
                                        aria-label={`Path of device ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <TextInput
                                        value={entry.permissions}
                                        onChange={(event) => {
                                            setDevice(index, {
                                                permissions:
                                                    event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="rwm"
                                        mono
                                        aria-label={`Permissions of device ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            onChange({
                                                ...runner,
                                                devices: devices.filter(
                                                    (_, at) => at !== index
                                                ),
                                            })
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </div>
                            ))}
                            <Button
                                size="sm"
                                onClick={() => {
                                    onChange({
                                        ...runner,
                                        devices: [
                                            ...devices,
                                            {
                                                path: '/dev/fuse',
                                                permissions: 'rwm',
                                            },
                                        ],
                                    })
                                }}
                            >
                                Add a device
                            </Button>
                        </div>
                    </Field>
                </div>
            </Disclosure>

            <div className="space-y-3">
                <Checkbox
                    checked={runner.nonRoot}
                    onCheckedChange={(checked) => {
                        set({ nonRoot: checked })
                    }}
                    label="Refuse to run as root"
                    description="Fails the start if the image would run as user 0."
                />
                <Checkbox
                    checked={runner.readOnlyRoot}
                    onCheckedChange={(checked) => {
                        set({ readOnlyRoot: checked })
                    }}
                    label="Read-only root filesystem"
                    description="Only volumes and temporary folders are writable. Breaks images that write elsewhere."
                />
            </div>
        </div>
    )
}
