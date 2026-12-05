import { isFixturesEnabled } from './fixture-mode'

/**
 * Demo-only pack photos for the fixture catalog. The public API carries no
 * product-image field (cards normally show the brochure-page evidence), so this
 * local layer keeps prototype builds photorealistic. It is compiled in only
 * when VITE_ENABLE_FIXTURES is set; production never sees these assets.
 */
const DEMO_PRODUCT_IMAGES: Readonly<Record<string, string>> = {
  // Sania Minyak Goreng Pouch 2 L
  '01930000-0000-7000-8000-000000002001': '/demo/products/sania-minyak-goreng-2l.webp',
  // Ultra Milk Susu UHT Full Cream 1 L
  '01930000-0000-7000-8000-000000002004': '/demo/products/ultra-milk-full-cream-1l.webp',
  // Kapal Api Kopi Bubuk Special Mix 10 x 24 g
  '01930000-0000-7000-8000-000000002009': '/demo/products/kapal-api-special-mix.webp',
}

export function getDemoProductImage(productId: string | null | undefined): string | null {
  if (!isFixturesEnabled() || !productId) {
    return null
  }
  return DEMO_PRODUCT_IMAGES[productId] ?? null
}
