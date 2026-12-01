// The personal feature's only importable surface (architecture rule R11):
// Option B personal settings, watchlists, shopping lists, guest import preview/commit,
// and account data export.
export {
  CannotDeleteDefaultListError,
  InvalidKeywordError,
  InvalidListItemMutationError,
  InvalidReferenceError,
  LimitExceededError,
  PersonalNotFoundError,
  VersionConflictError,
} from './errors'
export type {
  ImportCommitInput,
  ImportReceipt,
  PersonalExportPayload,
  ShoppingListWithItems,
  UserSettingsDto,
  WatchlistWithItems,
} from './errors'
export {
  addShoppingListItem,
  addWatchlistItem,
  createShoppingList,
  getUserSettings,
  listUserShoppingListsWithItems,
  listUserWatchlistsWithItems,
  patchUserSettings,
  removeShoppingList,
  removeShoppingListItem,
  removeWatchlistItem,
  renameShoppingList,
  updateShoppingListItem,
} from './service'
export { buildPersonalExport, commitGuestImport, previewGuestImport } from './import-export'
export type {
  ListSource,
  PersonalSql,
  PersonalSqlOrTx,
  PersonalTx,
  ShoppingListItemRow,
  ShoppingListRow,
  UserSettingsRow,
  WatchlistItemRow,
  WatchlistRow,
} from './repository'
