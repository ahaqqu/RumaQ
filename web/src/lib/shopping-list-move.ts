import type { QueryClient } from '@tanstack/react-query'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import { accountListsQueryOptions } from './account-queries'
import { apiRequest } from './api-client'

export type OfferListAssignmentAction = 'added' | 'moved' | 'unchanged'

export interface OfferListAssignment {
  listId: string
  listName: string
  action: OfferListAssignmentAction
}

/**
 * Moves an offer to a signed-in account shopping list. When the offer is not
 * in any list yet this adds it; when it is in other lists the old occurrences
 * are removed after the target has it, so choosing a custom list from the
 * add-toast picker moves the item instead of duplicating it.
 */
export async function moveAccountOfferToList(opts: {
  queryClient: QueryClient
  regionId?: string | null
  offer: PublicOfferDto
  targetListId: string
}): Promise<OfferListAssignment> {
  const { queryClient, regionId, offer, targetListId } = opts
  const listsData = await queryClient.fetchQuery({
    ...accountListsQueryOptions(regionId),
    staleTime: 0,
  })
  const target = listsData.lists.find((list) => list.id === targetListId)
  if (!target) {
    throw new Error('Shopping list not found')
  }

  const sources = listsData.lists.flatMap((list) =>
    list.items
      .filter((item) => item.kind === 'offer' && item.offerId === offer.offerId)
      .map((item) => ({ listId: list.id, item }))
  )
  const targetHasOffer = sources.some((source) => source.listId === target.id)
  const sourceOutsideTarget = sources.find((source) => source.listId !== target.id)

  if (!targetHasOffer) {
    const template = sources[0]?.item
    await apiRequest({
      method: 'post',
      path: '/account/lists/{listId}/items',
      pathParams: { listId: target.id },
      body: {
        kind: 'offer',
        offerId: offer.offerId,
        productId: offer.product.id,
        quantity: template?.quantity ?? 1,
        ...(template?.unitLabel ? { unitLabel: template.unitLabel } : {}),
      },
    })
  }

  let mutated = !targetHasOffer
  for (const source of sources) {
    if (source.listId === target.id) {
      continue
    }
    await apiRequest({
      method: 'delete',
      path: '/account/lists/{listId}/items/{itemId}',
      pathParams: { listId: source.listId, itemId: source.item.id },
    })
    mutated = true
  }

  if (mutated) {
    await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
  }

  const action: OfferListAssignmentAction = !targetHasOffer
    ? sources.length === 0
      ? 'added'
      : 'moved'
    : sourceOutsideTarget
      ? 'moved'
      : 'unchanged'

  return { listId: target.id, listName: target.name, action }
}
