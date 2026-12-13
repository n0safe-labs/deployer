import {
    pipeline,
    type BuildDecl,
    type SourceDecl,
} from '@/domains/source/model'
import type { RunnerDecl } from '@/domains/source/models/runner'
import { cn } from '@deployer/ui/dashboard'

/**
 * Source, build, image, run: the chain a release goes through, in the order it happens. A step
 * that does not apply (no build for a ready-made image) stays in place, dimmed, so the shape of the
 * chain never changes and the person sees WHY there is no builder.
 */
export function PipelineStrip({
    source,
    build,
    runs,
    runner,
    className,
}: {
    source: SourceDecl
    build: BuildDecl
    runs: string
    runner?: RunnerDecl
    className?: string
}) {
    const steps = pipeline(source, build, runs, runner)
    return (
        <ol
            className={cn(
                'grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4',
                className
            )}
            aria-label="What happens at each release"
        >
            {steps.map((step) => (
                <li
                    key={step.id}
                    className={cn(
                        'bg-card min-w-0 p-3',
                        step.skipped && 'bg-muted/40 text-muted-foreground'
                    )}
                >
                    <p className="text-sm font-medium">
                        {step.title}
                        {step.skipped ? ' (skipped)' : ''}
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs break-words">
                        {step.detail}
                    </p>
                </li>
            ))}
        </ol>
    )
}
