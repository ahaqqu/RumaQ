import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  accountMeQueryOptions,
  accountSettingsQueryKey,
  type ImportCommitBodyDto,
  type ImportCommitDto,
  type ImportPreviewDto,
} from '../../lib/account-queries'
import { apiRequest } from '../../lib/api-client'
import {
  GUEST_STORE_EVENT,
  createEmptyGuestStore,
  defaultPersonalStoragePort,
  hasGuestStoreData,
  type GuestStoreV1,
  type PersonalStoragePort,
} from '../../lib/guest-contract'
import { clearLocalDeviceData } from '../../lib/local-device-data'
import {
  OPEN_IMPORT_PREVIEW_EVENT,
  clearSignedInHint,
  hasSignedInHint,
  isImportDismissedForSession,
  markImportDismissedForSession,
  subscribeImportDismissed,
  subscribeSignedInHint,
  toGuestSnapshotDto,
} from './guestSnapshotAdapter'

export type ImportShoppingChoice = 'separate_list' | 'merge_append'

export interface UseImportPreviewControllerOptions {
  storagePort?: PersonalStoragePort
  autoTrigger?: boolean
  onImportSuccess?: (receipt: ImportCommitDto) => void
}

export interface ImportPreviewController {
  isOpen: boolean
  hasGuestData: boolean
  isAuthenticated: boolean
  preview: ImportPreviewDto | undefined
  isPreviewLoading: boolean
  previewError: unknown
  isSubmitting: boolean
  commitError: unknown
  receipt: ImportCommitDto | null
  openPreview: () => void
  deferImport: () => void
  retryPreview: () => void
  dismissReceipt: () => void
  submitImport: (opts: {
    shoppingStrategy: ImportCommitBodyDto['shoppingStrategy']
    separateListName?: string
    clearLocalAfterImport: boolean
  }) => void
}

const SERVER_EMPTY_GUEST = createEmptyGuestStore('id')

function subscribeGuestStorage(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener(GUEST_STORE_EVENT, onStoreChange)
  window.addEventListener('storage', onStoreChange)
  return () => {
    window.removeEventListener(GUEST_STORE_EVENT, onStoreChange)
    window.removeEventListener('storage', onStoreChange)
  }
}

/**
 * Coordinates Option B explicit guest-to-account import preview and commit.
 * Never fires GET /account/me for unauthenticated guests without a sign-in hint
 * or explicit open request, and never deletes local guest data until
 * POST /account/import acknowledges HTTP 2xx and the user confirmed clearing.
 */
export function useImportPreviewController(
  options: UseImportPreviewControllerOptions = {}
): ImportPreviewController {
  const { storagePort = defaultPersonalStoragePort, autoTrigger = true, onImportSuccess } = options

  const queryClient = useQueryClient()
  const [manualOpen, setManualOpen] = useState(false)
  const [receipt, setReceipt] = useState<ImportCommitDto | null>(null)
  const [guestRevision, setGuestRevision] = useState(0)

  const rawGuestVersion = useSyncExternalStore(
    subscribeGuestStorage,
    () => (typeof window === 'undefined' ? '' : JSON.stringify(storagePort.read())),
    () => ''
  )

  const guestStore: GuestStoreV1 = useMemo(() => {
    if (typeof window === 'undefined' || !rawGuestVersion) {
      return SERVER_EMPTY_GUEST
    }
    return storagePort.read()
  }, [rawGuestVersion, storagePort])

  const hasGuestData = hasGuestStoreData(guestStore)

  const dismissedInSession = useSyncExternalStore(
    subscribeImportDismissed,
    isImportDismissedForSession,
    () => false
  )

  const signedInHint = useSyncExternalStore(subscribeSignedInHint, hasSignedInHint, () => false)

  const baseMeOptions = accountMeQueryOptions()
  const meQuery = useQuery({
    ...baseMeOptions,
    queryFn: async (ctx) => {
      const fn = baseMeOptions.queryFn
      if (!fn) {
        return null
      }
      const result = await fn(ctx)
      if (!result) {
        clearSignedInHint()
      }
      return result
    },
    enabled: hasGuestData && (signedInHint || manualOpen),
    retry: false,
  })

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }
    const handleOpen = () => {
      setGuestRevision((v) => v + 1)
      setManualOpen(true)
    }
    window.addEventListener(OPEN_IMPORT_PREVIEW_EVENT, handleOpen)
    return () => {
      window.removeEventListener(OPEN_IMPORT_PREVIEW_EVENT, handleOpen)
    }
  }, [])

  const isAuthenticated = Boolean(meQuery.data)
  const isOpen =
    isAuthenticated && hasGuestData && (manualOpen || (autoTrigger && !dismissedInSession))

  const snapshot = useMemo(() => toGuestSnapshotDto(guestStore), [guestStore])

  const previewQuery = useQuery<ImportPreviewDto>({
    queryKey: ['account', 'import', 'preview', guestRevision, rawGuestVersion],
    queryFn: ({ signal }) =>
      apiRequest({
        method: 'post',
        path: '/account/import/preview',
        body: snapshot,
        signal,
      }),
    enabled: isOpen,
    retry: false,
  })

  const commitMutation = useMutation({
    mutationFn: async (vars: {
      shoppingStrategy: ImportCommitBodyDto['shoppingStrategy']
      separateListName?: string
      clearLocalAfterImport: boolean
    }) => {
      const previewData = previewQuery.data
      const applySettings = Boolean(
        previewData &&
        (previewData.settings.wouldApplyLocale !== null ||
          previewData.settings.wouldApplyRegionId !== null)
      )
      const importWatchlist = Boolean(previewData && previewData.watchlist.toAdd.length > 0)

      const body: ImportCommitBodyDto = {
        snapshot,
        applySettings,
        importWatchlist,
        shoppingStrategy: vars.shoppingStrategy,
        ...(vars.shoppingStrategy === 'separate_list' && vars.separateListName
          ? { separateListName: vars.separateListName }
          : {}),
      }

      const commitReceipt = await apiRequest({
        method: 'post',
        path: '/account/import',
        body,
      })

      return { commitReceipt, clearLocalAfterImport: vars.clearLocalAfterImport }
    },
    onSuccess: ({ commitReceipt, clearLocalAfterImport }) => {
      if (clearLocalAfterImport) {
        if (storagePort === defaultPersonalStoragePort) {
          clearLocalDeviceData()
        } else {
          storagePort.clear()
        }
      }
      markImportDismissedForSession()
      setManualOpen(false)
      setReceipt(commitReceipt)
      void queryClient.invalidateQueries({ queryKey: accountSettingsQueryKey })
      void queryClient.invalidateQueries({ queryKey: ['account', 'watchlists'] })
      void queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
      onImportSuccess?.(commitReceipt)
    },
  })

  const {
    mutate: runCommit,
    reset: resetCommit,
    isPending: isSubmitting,
    error: commitError,
  } = commitMutation

  const openPreview = useCallback(() => {
    setGuestRevision((v) => v + 1)
    resetCommit()
    setManualOpen(true)
  }, [resetCommit])

  const deferImport = useCallback(() => {
    markImportDismissedForSession()
    setManualOpen(false)
    resetCommit()
  }, [resetCommit])

  const retryPreview = useCallback(() => {
    void previewQuery.refetch()
  }, [previewQuery])

  const dismissReceipt = useCallback(() => {
    setReceipt(null)
  }, [])

  const submitImport = useCallback(
    (vars: {
      shoppingStrategy: ImportCommitBodyDto['shoppingStrategy']
      separateListName?: string
      clearLocalAfterImport: boolean
    }) => {
      runCommit(vars)
    },
    [runCommit]
  )

  return {
    isOpen,
    hasGuestData,
    isAuthenticated,
    preview: previewQuery.data,
    isPreviewLoading: previewQuery.isPending,
    previewError: previewQuery.error,
    isSubmitting,
    commitError,
    receipt,
    openPreview,
    deferImport,
    retryPreview,
    dismissReceipt,
    submitImport,
  }
}
