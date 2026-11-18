import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Announcer } from '../PageAnnouncer'

describe('Announcer', () => {
    let clock = 0
    let spoken: string[] = []
    let announcer: Announcer

    beforeEach(() => {
        vi.useFakeTimers()
        clock = 0
        spoken = []
        announcer = new Announcer(
            (message) => spoken.push(message),
            () => clock
        )
    })

    afterEach(() => {
        announcer.dispose()
        vi.useRealTimers()
    })

    it('speaks a transition immediately when the window is open', () => {
        announcer.announce('Deployment started')
        expect(spoken).toEqual(['Deployment started'])
    })

    it('dedupes the same transition inside the 2 s window', () => {
        announcer.announce('Deployment started')
        clock = 500
        announcer.announce('Deployment started')
        vi.advanceTimersByTime(5000)
        expect(spoken).toEqual(['Deployment started'])
    })

    it('throttles to one announcement per 2 s and keeps the newest', () => {
        announcer.announce('Deployment started')
        clock = 200
        announcer.announce('Node joined')
        clock = 400
        announcer.announce('Service deployed')
        expect(spoken).toEqual(['Deployment started'])

        clock = 2000
        vi.advanceTimersByTime(1800)
        expect(spoken).toEqual(['Deployment started', 'Service deployed'])
    })

    it('speaks again once the window has passed', () => {
        announcer.announce('Deployment started')
        clock = 2500
        announcer.announce('Deployment finished')
        expect(spoken).toEqual(['Deployment started', 'Deployment finished'])
    })

    it('stays silent for work that landed under 400 ms', () => {
        clock = 1000
        announcer.announce({ message: 'Deployment started', since: 900 })
        expect(spoken).toEqual([])

        announcer.announce({ message: 'Deployment started', since: 100 })
        expect(spoken).toEqual(['Deployment started'])
    })
})
