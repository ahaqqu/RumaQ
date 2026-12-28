import { expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { newId } from '../../domain'
import { findProductById, insertProduct } from './index'

describePg('the canonical products catalog table', () => {
  test('insertProduct and findProductById round-trip display metadata with nullable fields', async () => {
    const db = pgDb()
    const id = newId()
    await insertProduct(db.app, {
      id,
      name: 'Susu UHT Full Cream',
      brand: 'Ultra',
      sizeLabel: '1L',
      packLabel: 'Kotak',
      variant: 'Full Cream',
      categorySlug: null,
    })
    const found = await findProductById(db.app, id)
    expect(found).not.toBeNull()
    expect(found?.id).toBe(id)
    expect(found?.name).toBe('Susu UHT Full Cream')
    expect(found?.brand).toBe('Ultra')
    expect(found?.normalizedName).toBe('susu uht full cream')
    expect(found?.normalizedBrand).toBe('ultra')
    expect(found?.sizeLabel).toBe('1L')
    expect(found?.packLabel).toBe('Kotak')
    expect(found?.variant).toBe('Full Cream')
    expect(found?.categorySlug).toBeNull()
    expect(found?.version).toBe(1)

    const readonlyFound = await findProductById(db.readonly, id)
    expect(readonlyFound?.name).toBe('Susu UHT Full Cream')
    expect(await findProductById(db.app, newId())).toBeNull()
  })

  test('products_guard bumps version on update, freezes identity, and refuses delete (42501)', async () => {
    const db = pgDb()
    const id = newId()
    await insertProduct(db.app, { id, name: 'Minyak Goreng' })
    await db.app`update app.products set brand = 'Bimoli' where id = ${id}::uuid`
    const updated = await findProductById(db.app, id)
    expect(updated?.brand).toBe('Bimoli')
    expect(updated?.version).toBe(2)

    const idError = await db.app`
      update app.products set id = ${newId()}::uuid where id = ${id}::uuid`.catch((e) => e)
    expect((idError as { code?: string }).code).toBe('42501')

    const deleteError = await db.app`
      delete from app.products where id = ${id}::uuid`.catch((e) => e)
    expect((deleteError as { code?: string }).code).toBe('42501')

    const readonlyWriteError = await db.readonly`
      update app.products set name = 'Nope' where id = ${id}::uuid`.catch((e) => e)
    expect((readonlyWriteError as { code?: string }).code).toBe('42501')
  })

  test('merge constraints and products_guard enforce pair check, no self-merge, immutability, and acyclicity', async () => {
    const db = pgDb()
    const a = newId()
    const b = newId()
    const c = newId()
    const actorId = '00000000-0000-0000-0000-000000000002'
    await insertProduct(db.app, { id: a, name: 'Produk A' })
    await insertProduct(db.app, { id: b, name: 'Produk B' })
    await insertProduct(db.app, { id: c, name: 'Produk C' })

    // products_merge_pair rejects partial tuple
    const partialErr = await db.app`
      update app.products set merged_into_product_id = ${b}::uuid where id = ${a}::uuid`.catch(
      (e) => e
    )
    expect((partialErr as { code?: string }).code).toBe('23514')

    // products_no_self_merge rejects self-merge
    const selfErr = await db.app`
      update app.products
      set merged_into_product_id = ${a}::uuid, merged_at = now(), merged_by = ${actorId}::uuid
      where id = ${a}::uuid`.catch((e) => e)
    expect((selfErr as { code?: string }).code).toBe('23514')

    // Valid merge A -> B succeeds
    await db.app`
      update app.products
      set merged_into_product_id = ${b}::uuid, merged_at = now(), merged_by = ${actorId}::uuid
      where id = ${a}::uuid`
    const retiredA = await findProductById(db.app, a)
    expect(retiredA?.mergedIntoProductId).toBe(b)
    expect(retiredA?.mergedBy).toBe(actorId)
    expect(retiredA?.mergedAt).not.toBeNull()
    expect(retiredA?.version).toBe(2)

    // Any post-merge update on A is rejected (42501)
    const editMergedErr = await db.app`
      update app.products set name = 'Renamed' where id = ${a}::uuid`.catch((e) => e)
    expect((editMergedErr as { code?: string }).code).toBe('42501')

    const unmergeErr = await db.app`
      update app.products
      set merged_into_product_id = null, merged_at = null, merged_by = null
      where id = ${a}::uuid`.catch((e) => e)
    expect((unmergeErr as { code?: string }).code).toBe('42501')

    // Merging C into already-merged A is rejected (23514) — prevents cycles and fan-out chains
    const intoMergedErr = await db.app`
      update app.products
      set merged_into_product_id = ${a}::uuid, merged_at = now(), merged_by = ${actorId}::uuid
      where id = ${c}::uuid`.catch((e) => e)
    expect((intoMergedErr as { code?: string }).code).toBe('23514')
  })
})
