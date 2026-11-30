'use client'

import { RadioGroup } from '@deployer/ui/dashboard'

import { PRESETS } from '../defaults'

/** The starting points, each with the sentence that says what it does. */
export function PresetPicker({ value, onChange }: { value: string; onChange: (presetId: string) => void }) {
    return (
        <RadioGroup
            aria-label="Starting point for the preview policy"
            variant="cards"
            value={value}
            onValueChange={onChange}
            options={PRESETS.map((preset) => ({ value: preset.id, label: preset.name, description: preset.summary }))}
        />
    )
}

export const DEFAULT_PRESET_ID: string = PRESETS[0]?.id ?? 'every-pr'
