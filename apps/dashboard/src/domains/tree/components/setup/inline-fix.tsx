'use client'

import { ANY_SERVICE } from '../../overview/readiness'

import { FixControl } from './fix-control'
import { useReadiness } from './use-readiness'

/**
 * The inline fix for one requirement of a group, for places that only know ids (a row of Needs
 * attention). Renders only a fix that can be done in place: a choice, a checked field or declaring
 * an environment. Anything bigger is left to the row's own link.
 */
export function SetupInlineFix({
    groupId,
    requirementId,
}: {
    groupId: string
    requirementId: string
}) {
    const { state, apply, context, schema, isPending, requirements } =
        useReadiness(groupId, ANY_SERVICE)
    const requirement = requirements.find((entry) => entry.id === requirementId)
    if (isPending || requirement?.state !== 'unmet' || requirement.fix === null)
        return null
    const kind = requirement.fix.kind
    if (
        kind !== 'choose-provider' &&
        kind !== 'declare-environment' &&
        kind !== 'set-setting'
    )
        return null
    return (
        <FixControl
            requirement={requirement}
            env={{ state, apply, context, schema, groupId }}
        />
    )
}
