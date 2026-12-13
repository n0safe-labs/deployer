'use client'

import { useState } from 'react'

import type { ObservabilityDashboard } from '@deployer/bff-contracts'
import { Field, FormSheet, Select, TextInput } from '@deployer/ui/dashboard'

import { useCreateDashboard } from '@/domains/platform-metrics/hooks'
import {
    RANGE_PRESETS,
    rangePreset,
    type RangePreset,
} from '@/domains/platform-metrics/models/observability.model'

const STEPS = [60, 300, 900, 3_600] as const

/** Create the empty saved view; panels are added in the editor afterwards. */
export function CreateDashboardSheet({
    open,
    onOpenChange,
    onCreated,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onCreated: (dashboard: ObservabilityDashboard) => void
}) {
    const create = useCreateDashboard()
    const [name, setName] = useState('')
    const [range, setRange] = useState<RangePreset>('1h')
    const [step, setStep] = useState(60)

    function reset() {
        setName('')
        setRange('1h')
        setStep(60)
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) reset()
                onOpenChange(next)
            }}
            title="New dashboard"
            description="A saved view starts empty: give it a name and the defaults its panels will inherit."
            submitLabel="Create dashboard"
            pending={create.pending}
            submitDisabled={name.trim() === ''}
            onSubmit={(event) => {
                event.preventDefault()
                if (name.trim() === '') return
                create.mutate(
                    {
                        name: name.trim(),
                        description: null,
                        timeRangeSeconds: rangePreset(range).seconds,
                        stepSeconds: step,
                        isDefault: false,
                        panels: [],
                    },
                    {
                        onSuccess: (dashboard) => {
                            onCreated(dashboard)
                            reset()
                            onOpenChange(false)
                        },
                    }
                )
            }}
        >
            <Field label="Name" required>
                <TextInput
                    value={name}
                    onChange={(event) => {
                        setName(event.target.value)
                    }}
                    autoComplete="off"
                />
            </Field>
            <Field label="Default range">
                <Select
                    value={range}
                    onValueChange={(value) => {
                        setRange(value as RangePreset)
                    }}
                    options={RANGE_PRESETS.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                    }))}
                />
            </Field>
            <Field
                label="Default step"
                hint="A panel may pin its own step; otherwise it uses this one."
            >
                <Select
                    value={String(step)}
                    onValueChange={(value) => {
                        setStep(Number.parseInt(value, 10))
                    }}
                    options={STEPS.map((entry) => ({
                        value: String(entry),
                        label: `${String(entry)} s`,
                    }))}
                />
            </Field>
        </FormSheet>
    )
}
