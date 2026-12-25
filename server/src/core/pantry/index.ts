// The pantry feature's only importable surface (architecture rule R11):
// household pantry inventory CRUD, approved catalog search, and the
// HouseholdModuleHandler wired into HouseholdModuleRegistry at composition time.
export {
  PantryInvalidInputError,
  PantryInvalidReferenceError,
  PantryItemNotFoundError,
  PantryLimitExceededError,
  PantryVersionConflictError,
} from './errors'
export type {
  HydratedPantryItemDto,
  PantryExportItemDto,
  PantryListResultDto,
  PantrySummaryDto,
} from './errors'
export {
  createPantryItem,
  deletePantryItem,
  listPantryItems,
  pantryModuleHandler,
  searchPantryCatalog,
  updatePantryItem,
} from './service'
export type { PantryItemRow, PantrySql, PantrySqlOrTx, PantryTx } from './repository'
