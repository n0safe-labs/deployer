import type { DockerImage } from '@deployer/contracts-entities'
import type { DockerImageListInput } from '@deployer/runtime-contracts/modules/docker/images/list'
import { isRecord, isObjectLike } from '@n0safe-labs/type-guards'

import type { DockerRepository } from '../../facade/docker.repository'

/** Built by a factory in `DockerRepositoriesModule`. */
export class DockerImageCatalogRepository {
    constructor(private readonly dockerRepository: DockerRepository) {}

    listImages(
        ...args: Parameters<DockerRepository['listImages']>
    ): ReturnType<DockerRepository['listImages']> {
        return this.dockerRepository.listImages(...args)
    }

    inspectImage(
        ...args: Parameters<DockerRepository['inspectImage']>
    ): ReturnType<DockerRepository['inspectImage']> {
        return this.dockerRepository.inspectImage(...args)
    }

    filterImages(
        images: DockerImage[],
        input: DockerImageListInput
    ): DockerImage[] {
        return images.filter((item) => {
            const registryFilter = this.getFilterValue(input, 'registry')
            const repositoryFilter = this.getFilterValue(input, 'repository')
            const tagFilter = this.getFilterValue(input, 'tag')

            const registryMatch = this.includesIgnoreCase(
                item.registry,
                registryFilter
            )
            const repositoryMatch = this.includesIgnoreCase(
                item.repository,
                repositoryFilter
            )
            const tagMatch = this.includesIgnoreCase(item.tag ?? '', tagFilter)

            return registryMatch && repositoryMatch && tagMatch
        })
    }

    sortImages(
        images: DockerImage[],
        input: DockerImageListInput
    ): DockerImage[] {
        const direction = input.sortDirection === 'asc' ? 1 : -1
        const sortBy = input.sortBy ?? 'lastSeenAt'

        const copy = [...images]
        copy.sort((left, right) => {
            const leftValue = this.resolveSortValue(left, sortBy)
            const rightValue = this.resolveSortValue(right, sortBy)

            return leftValue.localeCompare(rightValue) * direction
        })

        return copy
    }

    paginateImages(images: DockerImage[], input: DockerImageListInput) {
        const offset = Math.max(0, input.offset ?? 0)
        const limit = Math.max(1, input.limit ?? 20)
        const data = images.slice(offset, offset + limit)

        return {
            data,
            meta: {
                total: images.length,
                offset,
                limit,
            },
        }
    }

    private getFilterValue(
        input: DockerImageListInput,
        key: 'registry' | 'repository' | 'tag'
    ): string | null {
        const filter = input.filter

        if (!isRecord(filter)) {
            return null
        }

        const raw = filter[key]

        if (!isObjectLike(raw)) {
            return null
        }

        const value = raw.value
        if (typeof value !== 'string') {
            return null
        }

        const normalized = value.trim()
        return normalized.length > 0 ? normalized : null
    }

    private includesIgnoreCase(
        candidate: string,
        needle: string | null
    ): boolean {
        if (!needle) {
            return true
        }

        return candidate.toLowerCase().includes(needle.toLowerCase())
    }

    private resolveSortValue(
        image: DockerImage,
        sortBy: DockerImageListInput['sortBy']
    ): string {
        switch (sortBy) {
            case 'createdAt':
                return image.createdAt
            case 'registry':
                return image.registry
            case 'repository':
                return image.repository
            case 'lastSeenAt':
            default:
                return image.lastSeenAt
        }
    }
}
