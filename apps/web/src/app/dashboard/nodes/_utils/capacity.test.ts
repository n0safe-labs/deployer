import { describe, expect, it } from 'vitest'

import { capacityForecast } from './capacity'

describe('capacityForecast', () => {
    it('subtracts the reserved total and the largest footprint', () => {
        const forecast = capacityForecast({
            ceiling: { cpuMillicores: 8000, memoryMb: 16_384 },
            reserved: { cpuMillicores: 3000, memoryMb: 4096 },
            footprints: [
                { cpuMillicores: 500, memoryMb: 512 },
                { cpuMillicores: 2000, memoryMb: 2048 },
            ],
        })

        expect(forecast.largest).toEqual({
            cpuMillicores: 2000,
            memoryMb: 2048,
        })
        expect(forecast.headroom).toEqual({
            cpuMillicores: 3000,
            memoryMb: 10_240,
        })
    })

    it('leaves headroom at ceiling minus reserved when nothing is allocated', () => {
        const forecast = capacityForecast({
            ceiling: { cpuMillicores: 4000, memoryMb: 8192 },
            reserved: { cpuMillicores: 1000, memoryMb: 2048 },
            footprints: [],
        })

        expect(forecast.largest).toBeNull()
        expect(forecast.headroom).toEqual({
            cpuMillicores: 3000,
            memoryMb: 6144,
        })
    })

    it('reports no headroom for a dimension with no ceiling', () => {
        const forecast = capacityForecast({
            ceiling: { cpuMillicores: null, memoryMb: 8192 },
            reserved: { cpuMillicores: 1000, memoryMb: 2048 },
            footprints: [],
        })

        expect(forecast.headroom.cpuMillicores).toBeNull()
        expect(forecast.headroom.memoryMb).toBe(6144)
    })

    it('goes negative when the node is over-allocated', () => {
        const forecast = capacityForecast({
            ceiling: { cpuMillicores: 1000, memoryMb: 1024 },
            reserved: { cpuMillicores: 900, memoryMb: 900 },
            footprints: [{ cpuMillicores: 500, memoryMb: 500 }],
        })

        expect(forecast.headroom).toEqual({
            cpuMillicores: -400,
            memoryMb: -376,
        })
    })
})
