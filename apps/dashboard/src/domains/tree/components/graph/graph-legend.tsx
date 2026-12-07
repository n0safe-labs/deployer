import { cn } from '@deployer/ui/dashboard'

import { ENV_BOX } from '@/domains/infra/components/infra-visuals'
import {
    EDGE_DASH,
    EDGE_WIDTH,
    EDGE_WORD,
} from '@/domains/infra/components/view-model'
import { ENV_KINDS, type EdgeKind } from '@/domains/infra/types'

const EDGE_ORDER: readonly EdgeKind[] = [
    'routes',
    'binds',
    'uses',
    'deploys',
    'previews',
    'tool',
    'shares',
]

const EDGE_MEANING: Record<EdgeKind, string> = {
    routes: 'a request travels this way',
    binds: 'one service calls another by name',
    uses: 'uses a platform or outside provider',
    deploys: 'delivers code or images',
    previews: 'a preview is wired to it',
    tool: 'a tool is attached',
    shares: 'one service serves many environments',
}

/** How to read the map: the line patterns, the environment boxes and the crossing marker. Every cue is also a word. */
export function GraphLegend({ className }: { className?: string }) {
    return (
        <section
            aria-label="How to read the map"
            className={cn(
                'border-border bg-card grid gap-4 rounded-lg border p-3 text-sm md:grid-cols-3',
                className
            )}
        >
            <div>
                <h3 className="mb-2 text-sm font-semibold">Lines</h3>
                <ul className="grid gap-1.5">
                    {EDGE_ORDER.map((kind) => (
                        <li key={kind} className="flex items-center gap-2">
                            <svg
                                aria-hidden
                                width="34"
                                height="8"
                                className="stroke-muted-foreground shrink-0"
                            >
                                <line
                                    x1="1"
                                    y1="4"
                                    x2="33"
                                    y2="4"
                                    strokeWidth={EDGE_WIDTH[kind]}
                                    strokeDasharray={EDGE_DASH[kind]}
                                />
                            </svg>
                            <span>
                                <span className="font-medium">
                                    {EDGE_WORD[kind]}
                                </span>
                                <span className="text-muted-foreground">
                                    : {EDGE_MEANING[kind]}
                                </span>
                            </span>
                        </li>
                    ))}
                </ul>
            </div>
            <div>
                <h3 className="mb-2 text-sm font-semibold">Environments</h3>
                <ul className="grid gap-1.5">
                    {ENV_KINDS.map((entry) => (
                        <li
                            key={entry.value}
                            className="flex items-center gap-2"
                        >
                            <span
                                aria-hidden
                                className={cn(
                                    'size-4 shrink-0 rounded-sm border',
                                    ENV_BOX[entry.value]
                                )}
                            />
                            <span>{entry.label}</span>
                        </li>
                    ))}
                    <li className="flex items-center gap-2">
                        <span
                            aria-hidden
                            className="border-border size-4 shrink-0 rounded-sm border border-dashed"
                        />
                        <span>Outside the platform (dashed outline)</span>
                    </li>
                </ul>
            </div>
            <div>
                <h3 className="mb-2 text-sm font-semibold">Crossings</h3>
                <p className="flex items-start gap-2">
                    <svg
                        aria-hidden
                        width="34"
                        height="16"
                        className="mt-0.5 shrink-0"
                    >
                        <line
                            x1="1"
                            y1="8"
                            x2="33"
                            y2="8"
                            strokeWidth="3"
                            className="stroke-fault"
                        />
                        <path
                            d="M17 0 25 8 17 16 9 8z"
                            className="fill-fault"
                        />
                    </svg>
                    <span>
                        <span className="font-medium">
                            A thick line with a diamond
                        </span>
                        <span className="text-muted-foreground">
                            {' '}
                            crosses an environment, a group or the platform.
                            These are the links worth a look.
                        </span>
                    </span>
                </p>
            </div>
        </section>
    )
}
