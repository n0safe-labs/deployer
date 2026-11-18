/**
 * Service detail loading state.
 *
 * One source with the layout's Suspense fallback (`ServiceDetailSkeleton`), but
 * this boundary renders inside the layout's real header, so it only paints the
 * body shape — header bones here would be a second header.
 */
export { ServiceDetailContentSkeleton as default } from './_components/service-detail-skeleton'
