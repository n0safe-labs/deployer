import { describe, expect, it } from 'vitest'

import type { ViewState } from '@/components/dashboard/persisted-state'

import {
    DEPLOYMENT_COLUMNS,
    DEPLOYMENT_VIEW_DEFAULTS,
    deploymentViewFilters,
    isDeploymentViewCustomized,
    visibleDeploymentColumns,
} from './deployment-view-state'

const view = (over: Partial<ViewState> = {}): ViewState => ({
    ...DEPLOYMENT_VIEW_DEFAULTS,
    ...over,
})

describe('deployment view state', () => {
    it('defaults to every run, newest first, all columns', () => {
        expect(deploymentViewFilters(DEPLOYMENT_VIEW_DEFAULTS)).toEqual({
            search: '',
            status: 'all',
            environment: 'all',
            sort: 'newest',
            favouritesOnly: false,
        })
        expect(visibleDeploymentColumns(DEPLOYMENT_VIEW_DEFAULTS)).toEqual(
            DEPLOYMENT_COLUMNS
        )
        expect(isDeploymentViewCustomized(DEPLOYMENT_VIEW_DEFAULTS)).toBe(false)
    })

    it('re-validates stored unions instead of casting them', () => {
        expect(
            deploymentViewFilters(
                view({
                    filters: {
                        search: 'api',
                        status: 'bogus',
                        sort: 'sideways',
                        environment: 'staging',
                        favouritesOnly: 'true',
                    },
                })
            )
        ).toEqual({
            search: 'api',
            status: 'all',
            environment: 'staging',
            sort: 'newest',
            favouritesOnly: true,
        })
    })

    it('keeps only known, still-existing columns', () => {
        expect(
            visibleDeploymentColumns(
                view({ columns: ['service', 'removed-column'] })
            )
        ).toEqual(['service'])
        // An all-unknown selection is treated as "show everything".
        expect(visibleDeploymentColumns(view({ columns: ['gone'] }))).toEqual(
            DEPLOYMENT_COLUMNS
        )
    })

    it('marks any deviation as customized', () => {
        expect(isDeploymentViewCustomized(view({ favourites: ['d1'] }))).toBe(
            true
        )
        expect(isDeploymentViewCustomized(view({ columns: ['status'] }))).toBe(
            true
        )
        expect(
            isDeploymentViewCustomized(
                view({
                    filters: {
                        ...DEPLOYMENT_VIEW_DEFAULTS.filters,
                        status: 'failed',
                    },
                })
            )
        ).toBe(true)
    })
})
