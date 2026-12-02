import { createFileRoute } from '@tanstack/react-router'
import { ProductDetailPage } from '../features/catalog/ProductDetailPage'

function ProductDetailRouteComponent() {
  const { productId } = Route.useParams()
  return <ProductDetailPage productId={productId} />
}

export const Route = createFileRoute('/products/$productId')({
  component: ProductDetailRouteComponent,
})
