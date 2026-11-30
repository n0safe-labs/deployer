'use client'

import { formatBytes, formatNumber } from '@/lib/format'
import { AuthDashboardDockerImages } from '@/routes'


import { Band, Fact } from './band'
import { UnknownValue } from './unknown-value'

import type { ImagePressure } from '../../_utils/overview'

/**
 * Band 2 — disk headroom, stated as exactly what the API can prove: the image
 * bytes on this engine and how much of that is untagged. Free disk needs the
 * engine's `df`, which no read exposes yet, so it is `—` with that reason
 * instead of a number derived from a sample.
 */
export function PressureBand({ pressure }: { pressure: ImagePressure }) {
    const lowerBound = pressure.truncated || pressure.unknownSizes > 0
    return (
        <Band
            title="Pressure"
            meta={
                pressure.truncated
                    ? `${formatNumber(pressure.loaded)} of ${formatNumber(pressure.total)} images read`
                    : `${formatNumber(pressure.total)} images`
            }
            action={
                <AuthDashboardDockerImages.Link className="font-medium underline underline-offset-4">
                    Review images
                </AuthDashboardDockerImages.Link>
            }
        >
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <Fact label="Image bytes">
                    <span className="tabular-nums">
                        {lowerBound ? 'at least ' : null}
                        {formatBytes(pressure.knownBytes)}
                    </span>
                </Fact>
                <Fact label="Reclaimable (untagged)">
                    <span className="tabular-nums">
                        {formatBytes(pressure.danglingBytes)}
                    </span>
                </Fact>
                <Fact label="Untagged images">
                    <span className="tabular-nums">
                        {formatNumber(pressure.danglingCount)}
                    </span>
                </Fact>
                <Fact label="Free disk">
                    <UnknownValue
                        field="Free disk"
                        reason="the engine's disk usage is not exposed by the API yet"
                    />
                </Fact>
            </dl>
            <p className="text-muted-foreground mt-2 text-xs">
                Only untagged images can be reclaimed without a disk report;
                volumes and the build cache are not counted here.
                {pressure.unknownSizes > 0
                    ? ` ${formatNumber(pressure.unknownSizes)} images report no size.`
                    : null}
            </p>
        </Band>
    )
}
