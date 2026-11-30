import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { ProjectEnvironment } from '../_utils/environments-model'

/**
 * Environment kind as a chip with a dot (`wave-4/07 §3`). The word carries the
 * meaning; the dot is a quieter category marker than a status lamp.
 */
export function EnvironmentKindChip({
    kind,
}: {
    kind: ProjectEnvironment['kind']
}) {
    return (
        <Badge variant="outline" className="gap-1.5 font-normal">
            <span
                aria-hidden
                className="bg-status-idle size-1.5 rounded-full"
            />
            {kind}
        </Badge>
    )
}
