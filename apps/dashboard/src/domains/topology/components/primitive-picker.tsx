'use client'

import { RadioGroup } from '@deployer/ui/dashboard'

import {
    EXPOSURE_LABEL,
    PRIMITIVE_GROUP_LABEL,
    PRIMITIVES,
    type Primitive,
    type PrimitiveGroup,
    type PrimitiveInfo,
} from '../core/types'

import { pick } from './shared'

const GROUPS = Object.keys(PRIMITIVE_GROUP_LABEL) as PrimitiveGroup[]
export const PRIMITIVE_VALUES: readonly Primitive[] = PRIMITIVES.map(
    (entry) => entry.value
)

/** "Starts with 2 copies, port reaches this project, keeps its data": what choosing a primitive sets up. */
export function defaultsLine(info: PrimitiveInfo): string {
    const runsToCompletion =
        info.defaultReplicas === 0 && info.processType !== 'web'
    const ports =
        info.group === 'run'
            ? ''
            : `, port reaches ${EXPOSURE_LABEL[info.defaultExposure].toLowerCase()}`
    const data = info.stateful ? ', keeps its data on a volume' : ''
    if (info.defaultReplicas === 0) {
        return runsToCompletion
            ? `Runs when triggered and stops${data}.`
            : `Scales to zero when idle${ports}${data}.`
    }
    const copies = `${String(info.defaultReplicas)} ${info.defaultReplicas === 1 ? 'copy' : 'copies'}`
    return `Starts with ${copies}${ports}${data}.`
}

/** Every primitive, grouped by what it does, each with its hint and the defaults it brings. */
export function PrimitivePicker({
    value,
    onChange,
}: {
    value: Primitive
    onChange: (primitive: Primitive) => void
}) {
    return (
        <div className="space-y-4">
            {GROUPS.map((group) => (
                <div key={group} className="space-y-2">
                    <h3 className="text-muted-foreground text-sm font-medium">
                        {PRIMITIVE_GROUP_LABEL[group]}
                    </h3>
                    <RadioGroup
                        aria-label={PRIMITIVE_GROUP_LABEL[group]}
                        value={value}
                        onValueChange={(next) => {
                            onChange(pick(PRIMITIVE_VALUES, next, 'webapp'))
                        }}
                        options={PRIMITIVES.filter(
                            (entry) => entry.group === group
                        ).map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                            description: `${entry.hint} ${defaultsLine(entry)}`,
                        }))}
                    />
                </div>
            ))}
        </div>
    )
}
