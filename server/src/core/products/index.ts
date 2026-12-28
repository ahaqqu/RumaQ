// The products feature's only importable surface (architecture rule R11):
// minimal canonical product display identity, lookup, admin listing, and merge helpers.
export {
  backfillMergedTargetProductTx,
  findProductById,
  insertProduct,
  listAdminProductsPage,
  listMergedFromProductIds,
  lockProductForUpdate,
  lockProductsForUpdate,
  markProductMergedTx,
  repointMergedProductPersonalStateTx,
  updateProductDisplayFieldsTx,
} from './repository'
export type {
  AdminProductListRow,
  InsertProductInput,
  PersonalStateRepointCounts,
  Product,
  ProductsSql,
  ProductsSqlOrTx,
  ProductsTx,
  UpdateProductDisplayFieldsInput,
} from './repository'
