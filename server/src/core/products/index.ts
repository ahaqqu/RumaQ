// The products feature's only importable surface (architecture rule R11):
// minimal canonical product display identity and lookup.
export {
  findProductById,
  insertProduct,
  lockProductForUpdate,
  updateProductDisplayFieldsTx,
} from './repository'
export type {
  InsertProductInput,
  Product,
  ProductsSql,
  ProductsSqlOrTx,
  ProductsTx,
  UpdateProductDisplayFieldsInput,
} from './repository'
