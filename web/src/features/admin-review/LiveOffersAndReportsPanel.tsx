import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  AlertCircle,
  Check,
  EyeOff,
  Flag,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { NonPromoFlagsPanel } from './NonPromoFlagsPanel'
import { ModalDialog } from '../../components/ModalDialog'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import {
  adminLiveOffersQueryOptions,
  adminReportsQueryOptions,
  useHideLiveOfferMutation,
  usePatchLiveOfferMutation,
  useResolveReportMutation,
  useRestoreLiveOfferMutation,
  type AdminPatchLiveOfferBody,
  type AdminReportStatusFilter,
} from '../../lib/admin-queries'
import { formatIdr, formatWibDateRange, formatWibDateTime } from '../../lib/truth-formatters'

export interface EditableLiveOffer {
  offerId: string
  productBrand: string | null
  productName: string | null
  productSizeLabel: string | null
  memberRequired: boolean
  validFrom: string | null
  validUntilInclusive: string | null
  pwpMinSpendIdr: number | null
  promoLabels: string[]
  paymentOrChannelCondition: string | null
  regionalNote: string | null
  prices: ReadonlyArray<{
    basis: 'shelf' | 'member'
    amount: number
    perUnitBasis: string | null
  }>
}

interface EditDraft {
  offerId: string
  productLabel: string
  shelfPrice: string
  shelfPerUnitBasis: string
  memberPrice: string
  memberPerUnitBasis: string
  memberRequired: boolean
  validFrom: string
  validUntilInclusive: string
  pwpMinSpendIdr: string
  promoLabels: string
  paymentOrChannelCondition: string
  regionalNote: string
}

function buildEditDraft(offer: EditableLiveOffer): EditDraft {
  const shelf = offer.prices.find((p) => p.basis === 'shelf')
  const member = offer.prices.find((p) => p.basis === 'member')
  const productLabel = [offer.productBrand, offer.productName, offer.productSizeLabel]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(' ')
  return {
    offerId: offer.offerId,
    productLabel: productLabel || offer.offerId.slice(0, 8),
    shelfPrice: shelf ? String(shelf.amount) : '',
    shelfPerUnitBasis: shelf?.perUnitBasis ?? '',
    memberPrice: member ? String(member.amount) : '',
    memberPerUnitBasis: member?.perUnitBasis ?? '',
    memberRequired: offer.memberRequired,
    validFrom: offer.validFrom ?? '',
    validUntilInclusive: offer.validUntilInclusive ?? '',
    pwpMinSpendIdr: offer.pwpMinSpendIdr !== null ? String(offer.pwpMinSpendIdr) : '',
    promoLabels: offer.promoLabels.join(', '),
    paymentOrChannelCondition: offer.paymentOrChannelCondition ?? '',
    regionalNote: offer.regionalNote ?? '',
  }
}

function parseOptionalInt(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!/^\d+$/.test(trimmed)) return 'invalid'
  const num = Number(trimmed)
  if (!Number.isSafeInteger(num) || num < 0 || num > 100_000_000) return 'invalid'
  return num
}

/**
 * Desktop-first admin panel for managing already-published live offers (search, edit, hide)
 * and triaging user-submitted issue reports (resolve / dismiss).
 */
export function LiveOffersAndReportsPanel() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  // Live offers state
  const [offerStatus, setOfferStatus] = useState<'live' | 'hidden'>('live')
  const [offerSearchInput, setOfferSearchInput] = useState('')
  const [offerSearchQuery, setOfferSearchQuery] = useState('')
  const [onlyReported, setOnlyReported] = useState(false)
  const [offersPage, setOffersPage] = useState(1)
  const [liveNotice, setLiveNotice] = useState<string | null>(null)
  const [restoreError, setRestoreError] = useState<string | null>(null)

  // Edit modal state
  const [editTarget, setEditTarget] = useState<EditableLiveOffer | null>(null)

  // Hide confirmation modal state
  const [hideTarget, setHideTarget] = useState<EditableLiveOffer | null>(null)

  // Reports state
  const [reportStatus, setReportStatus] = useState<AdminReportStatusFilter>('open')
  const [reportsPage, setReportsPage] = useState(1)
  const [reportNotice, setReportNotice] = useState<string | null>(null)

  const liveOffersQuery = useQuery(
    adminLiveOffersQueryOptions({
      status: offerStatus,
      q: offerSearchQuery,
      hasOpenReports: onlyReported || undefined,
      page: offersPage,
      limit: 20,
    })
  )

  const reportsQuery = useQuery(
    adminReportsQueryOptions({
      status: reportStatus,
      page: reportsPage,
      limit: 20,
    })
  )

  const resolveReportMutation = useResolveReportMutation()
  const restoreOfferMutation = useRestoreLiveOfferMutation()

  const handleStatusChange = (next: 'live' | 'hidden') => {
    if (next === offerStatus) return
    setOfferStatus(next)
    setOffersPage(1)
    setLiveNotice(null)
    setRestoreError(null)
  }

  const handleRestoreOffer = async (offerId: string) => {
    setLiveNotice(null)
    setRestoreError(null)
    try {
      await restoreOfferMutation.mutateAsync({ offerId })
      setLiveNotice(t('admin.liveOffersRestoreSuccess'))
    } catch (error) {
      const apiErr = error as { status?: number; message?: string }
      if (apiErr.status === 409) {
        setRestoreError(t('admin.liveOffersRestoreConflict'))
      } else {
        setRestoreError(apiErr.message || t('admin.liveOffersRestoreConflict'))
      }
    }
  }

  const handleSearchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setOffersPage(1)
    setOfferSearchQuery(offerSearchInput.trim())
  }

  const openEditModal = (offer: EditableLiveOffer) => {
    setLiveNotice(null)
    setEditTarget(offer)
  }

  const openHideModal = (offer: EditableLiveOffer) => {
    setLiveNotice(null)
    setHideTarget(offer)
  }

  const handleResolveReport = async (reportId: string, status: 'resolved' | 'dismissed') => {
    setReportNotice(null)
    try {
      await resolveReportMutation.mutateAsync({ reportId, status })
      setReportNotice(t('admin.reportsResolveSuccess'))
    } catch {
      // Error surfaced via resolveReportMutation.error
    }
  }

  const liveItems = liveOffersQuery.data?.items ?? []
  const liveTotal = liveOffersQuery.data?.total ?? 0
  const liveHasNext = offersPage * 20 < liveTotal

  const reportItems = reportsQuery.data?.items ?? []
  const reportTotal = reportsQuery.data?.total ?? 0
  const reportHasNext = reportsPage * 20 < reportTotal

  return (
    <div data-testid="live-offers-and-reports-panel" className="space-y-6">
      {/* Non-Promo OCR Flags Audit */}
      <NonPromoFlagsPanel />

      {/* Live Published Offers */}
      <section
        aria-labelledby="live-offers-heading"
        className="space-y-4 rounded-2xl border border-line-2 bg-surface p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div>
            <h2 id="live-offers-heading" className="font-display text-lg font-bold text-ink">
              {t('admin.liveOffersHeading')}
            </h2>
            <p className="text-xs font-semibold text-ink-3">
              {t('admin.liveOffersPagination', { page: offersPage, total: liveTotal })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={t('admin.liveOffersStatusFilterLabel')}
              data-testid="live-offers-status-toggle"
              className="inline-flex rounded-xl border border-line-control bg-surface-2 p-0.5"
            >
              <button
                type="button"
                data-testid="live-offers-status-live"
                aria-pressed={offerStatus === 'live'}
                onClick={() => handleStatusChange('live')}
                className={`min-h-[44px] rounded-[10px] px-3.5 text-xs font-bold transition-colors ${
                  offerStatus === 'live'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-2 hover:text-ink'
                }`}
              >
                {t('admin.liveOffersTabLive')}
              </button>
              <button
                type="button"
                data-testid="live-offers-status-hidden"
                aria-pressed={offerStatus === 'hidden'}
                onClick={() => handleStatusChange('hidden')}
                className={`min-h-[44px] rounded-[10px] px-3.5 text-xs font-bold transition-colors ${
                  offerStatus === 'hidden'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-2 hover:text-ink'
                }`}
              >
                {t('admin.liveOffersTabHidden')}
              </button>
            </div>

            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
              <label className="relative">
                <span className="sr-only">{t('admin.liveOffersSearchLabel')}</span>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  data-testid="live-offers-search-input"
                  value={offerSearchInput}
                  onChange={(e) => setOfferSearchInput(e.target.value)}
                  placeholder={t('admin.liveOffersSearchPlaceholder')}
                  className="min-h-[44px] w-56 rounded-xl border border-line-control bg-surface pl-9 pr-3 text-xs font-semibold text-ink placeholder:text-ink-3 sm:w-64"
                />
              </label>
              {offerSearchQuery ? (
                <button
                  type="button"
                  aria-label={t('nav.clearSearch')}
                  onClick={() => {
                    setOfferSearchInput('')
                    setOfferSearchQuery('')
                    setOffersPage(1)
                  }}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-dark px-3.5 text-xs font-bold text-ink-on-dark hover:bg-dark-2"
              >
                {t('nav.searchSubmit')}
              </button>
            </form>

            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2">
              <input
                type="checkbox"
                checked={onlyReported}
                onChange={(e) => {
                  setOnlyReported(e.target.checked)
                  setOffersPage(1)
                }}
                className="h-4 w-4 accent-berry"
              />
              <span>{t('admin.liveOffersOnlyReported')}</span>
            </label>

            <button
              type="button"
              onClick={() => void liveOffersQuery.refetch()}
              aria-label={t('admin.refreshQueue')}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {liveNotice ? (
          <p
            role="status"
            data-testid="live-offers-notice"
            className="rounded-xl bg-emerald-soft px-3 py-2 text-xs font-bold text-emerald-ink"
          >
            {liveNotice}
          </p>
        ) : null}

        {restoreError ? (
          <p
            role="alert"
            data-testid="live-offers-restore-error"
            className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
          >
            {restoreError}
          </p>
        ) : null}

        {liveOffersQuery.isPending ? (
          <StatePanel state="loading" skeletonCount={3} />
        ) : liveOffersQuery.isError ? (
          <StatePanel
            state={classifyApiError(liveOffersQuery.error)}
            onRetry={() => void liveOffersQuery.refetch()}
          />
        ) : liveItems.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface-2/60 p-6 text-center text-sm font-semibold text-ink-2">
            {offerStatus === 'hidden'
              ? t('admin.liveOffersHiddenEmpty')
              : t('admin.liveOffersEmpty')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] font-extrabold uppercase tracking-wide text-ink-3">
                  <th className="py-2.5 pr-3">{t('admin.liveOffersColProduct')}</th>
                  <th className="px-3 py-2.5">{t('admin.liveOffersColPrice')}</th>
                  <th className="px-3 py-2.5">
                    {offerStatus === 'hidden'
                      ? t('admin.liveOffersColWithdrawnAt')
                      : t('admin.liveOffersColValidity')}
                  </th>
                  <th className="px-3 py-2.5">{t('admin.liveOffersColReports')}</th>
                  <th className="py-2.5 pl-3 text-right">{t('admin.liveOffersColActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {liveItems.map((offer) => {
                  const shelf = offer.prices.find((p) => p.basis === 'shelf')
                  const member = offer.prices.find((p) => p.basis === 'member')
                  const productLabel =
                    [offer.productBrand, offer.productName].filter(Boolean).join(' ') ||
                    offer.offerId.slice(0, 8)
                  return (
                    <tr
                      key={offer.offerId}
                      data-testid={`live-offer-row-${offer.offerId}`}
                      className="align-top"
                    >
                      <td className="py-3 pr-3">
                        <p className="font-bold text-ink">
                          {offer.productBrand ? `${offer.productBrand} ` : ''}
                          {offer.productName ?? '—'}
                        </p>
                        <p className="text-[11px] font-semibold text-ink-3">
                          {[offer.productSizeLabel, offer.storeName, offer.campaignTitle]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <div className="space-y-1">
                          {shelf ? (
                            <p className="tabular-nums font-bold text-ink">
                              Rp {formatIdr(shelf.amount, locale)}
                            </p>
                          ) : null}
                          {member ? (
                            <p className="tabular-nums font-bold text-berry-deep">
                              {t('truth.memberPrice')}: Rp {formatIdr(member.amount, locale)}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap gap-1">
                            {offer.memberRequired ? (
                              <span className="rounded-md bg-berry-soft px-1.5 py-0.5 text-[10px] font-bold text-berry-deep">
                                {t('truth.memberOnly')}
                              </span>
                            ) : null}
                            {offer.pwpMinSpendIdr !== null ? (
                              <span
                                data-testid={`live-offer-pwp-${offer.offerId}`}
                                className="rounded-md bg-berry-soft px-1.5 py-0.5 text-[10px] font-bold text-berry-deep"
                              >
                                {t('truth.pwpBadge')}
                                {offer.pwpMinSpendIdr > 0
                                  ? ` · ${t('truth.pwpMinSpend', {
                                      amount: `Rp ${formatIdr(offer.pwpMinSpendIdr, locale)}`,
                                    })}`
                                  : ''}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 font-semibold text-ink-2">
                        {offerStatus === 'hidden' ? (
                          offer.withdrawnAt ? (
                            <time
                              dateTime={offer.withdrawnAt}
                              data-testid={`hidden-offer-withdrawn-at-${offer.offerId}`}
                            >
                              {formatWibDateTime(offer.withdrawnAt, locale)}
                            </time>
                          ) : (
                            '—'
                          )
                        ) : offer.validFrom && offer.validUntilInclusive ? (
                          formatWibDateRange(offer.validFrom, offer.validUntilInclusive, locale)
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {offer.openReportCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2.5 py-0.5 text-[11px] font-bold text-danger">
                            <Flag className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>
                              {t('admin.liveOffersOpenReportsBadge', {
                                count: offer.openReportCount,
                              })}
                            </span>
                          </span>
                        ) : (
                          <span className="text-ink-3">0</span>
                        )}
                      </td>
                      <td className="py-3 pl-3">
                        <div className="flex justify-end gap-2">
                          {offerStatus === 'hidden' ? (
                            <button
                              type="button"
                              data-testid={`restore-offer-btn-${offer.offerId}`}
                              disabled={restoreOfferMutation.isPending}
                              aria-label={t('admin.liveOffersRestoreAria', { name: productLabel })}
                              onClick={() => void handleRestoreOffer(offer.offerId)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald px-3.5 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t('admin.liveOffersRestoreButton')}</span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                data-testid={`live-offer-edit-${offer.offerId}`}
                                onClick={() => openEditModal(offer)}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{t('admin.liveOffersEditButton')}</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`live-offer-hide-${offer.offerId}`}
                                onClick={() => openHideModal(offer)}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft px-3 text-xs font-bold text-danger hover:bg-danger-soft/80"
                              >
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{t('admin.liveOffersHideButton')}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {liveTotal > 20 ? (
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={offersPage <= 1}
              onClick={() => setOffersPage((p) => Math.max(1, p - 1))}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              {t('common.previous')}
            </button>
            <button
              type="button"
              disabled={!liveHasNext}
              onClick={() => setOffersPage((p) => p + 1)}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              {t('common.next')}
            </button>
          </div>
        ) : null}
      </section>

      {/* User Issue Reports */}
      <section
        aria-labelledby="admin-reports-heading"
        className="space-y-4 rounded-2xl border border-line-2 bg-surface p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div>
            <h2 id="admin-reports-heading" className="font-display text-lg font-bold text-ink">
              {t('admin.reportsHeading')}
            </h2>
            <p className="text-xs font-semibold text-ink-3">
              {t('admin.reportsPagination', { page: reportsPage, total: reportTotal })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs">
              <span className="font-bold text-ink-2">{t('admin.reportsStatusFilterLabel')}</span>
              <select
                data-testid="admin-reports-status-filter"
                value={reportStatus}
                onChange={(e) => {
                  setReportStatus(e.target.value as AdminReportStatusFilter)
                  setReportsPage(1)
                }}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
              >
                <option value="open">{t('admin.reportsStatusOpen')}</option>
                <option value="resolved">{t('admin.reportsStatusResolved')}</option>
                <option value="dismissed">{t('admin.reportsStatusDismissed')}</option>
                <option value="all">{t('admin.reportsStatusAll')}</option>
              </select>
            </label>

            <button
              type="button"
              onClick={() => void reportsQuery.refetch()}
              aria-label={t('admin.refreshQueue')}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {reportNotice ? (
          <p
            role="status"
            data-testid="admin-reports-notice"
            className="rounded-xl bg-emerald-soft px-3 py-2 text-xs font-bold text-emerald-ink"
          >
            {reportNotice}
          </p>
        ) : null}

        {resolveReportMutation.isError ? (
          <p
            role="alert"
            className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
          >
            {resolveReportMutation.error.message}
          </p>
        ) : null}

        {reportsQuery.isPending ? (
          <StatePanel state="loading" skeletonCount={2} />
        ) : reportsQuery.isError ? (
          <StatePanel
            state={classifyApiError(reportsQuery.error)}
            onRetry={() => void reportsQuery.refetch()}
          />
        ) : reportItems.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface-2/60 p-6 text-center text-sm font-semibold text-ink-2">
            {t('admin.reportsEmpty')}
          </div>
        ) : (
          <ul className="space-y-3">
            {reportItems.map((report) => (
              <li
                key={report.id}
                data-testid={`admin-report-row-${report.id}`}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface-2/50 p-3.5 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 font-bold text-warn-ink">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{t(`report.reasons.${report.reason}`)}</span>
                    </span>
                    <span className="font-bold text-ink">
                      {report.productBrand ? `${report.productBrand} ` : ''}
                      {report.productName ?? report.offerId.slice(0, 8)}
                    </span>
                    {report.storeName ? (
                      <span className="font-semibold text-ink-3">· {report.storeName}</span>
                    ) : null}
                  </div>
                  <p className="text-ink-2">
                    {report.notes && report.notes.trim() ? report.notes : t('admin.reportsNoNotes')}
                  </p>
                  <p className="text-[11px] font-semibold text-ink-3">
                    <time dateTime={report.createdAt}>
                      {formatWibDateTime(report.createdAt, locale)}
                    </time>
                    {report.campaignTitle ? ` · ${report.campaignTitle}` : ''}
                    {` · ${t(
                      report.status === 'resolved'
                        ? 'admin.reportsStatusResolved'
                        : report.status === 'dismissed'
                          ? 'admin.reportsStatusDismissed'
                          : 'admin.reportsStatusOpen'
                    )}`}
                  </p>
                </div>

                {report.status === 'open' ? (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid={`report-resolve-${report.id}`}
                      disabled={resolveReportMutation.isPending}
                      onClick={() => void handleResolveReport(report.id, 'resolved')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-berry px-3.5 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>{t('admin.reportsResolveButton')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`report-dismiss-${report.id}`}
                      disabled={resolveReportMutation.isPending}
                      onClick={() => void handleResolveReport(report.id, 'dismissed')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      <span>{t('admin.reportsDismissButton')}</span>
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {reportTotal > 20 ? (
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={reportsPage <= 1}
              onClick={() => setReportsPage((p) => Math.max(1, p - 1))}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              {t('common.previous')}
            </button>
            <button
              type="button"
              disabled={!reportHasNext}
              onClick={() => setReportsPage((p) => p + 1)}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              {t('common.next')}
            </button>
          </div>
        ) : null}
      </section>

      <LiveOfferEditModal
        offer={editTarget}
        onClose={() => setEditTarget(null)}
        onSuccess={() => setLiveNotice(t('admin.liveOffersEditSuccess'))}
      />

      <LiveOfferHideModal
        offer={hideTarget}
        onClose={() => setHideTarget(null)}
        onSuccess={() => setLiveNotice(t('admin.liveOffersHideSuccess'))}
      />
    </div>
  )
}

export interface LiveOfferEditModalProps {
  offer: EditableLiveOffer | null
  onClose: () => void
  onSuccess: () => void
}

/**
 * Shared accessible modal for editing a live published offer (creates a new offer version).
 */
export function LiveOfferEditModal({ offer, onClose, onSuccess }: LiveOfferEditModalProps) {
  const { t } = useTranslation()
  const patchOfferMutation = usePatchLiveOfferMutation()
  const [mirroredOfferId, setMirroredOfferId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null)
  const [editValidationError, setEditValidationError] = useState<string | null>(null)

  const currentId = offer?.offerId ?? null
  if (currentId !== mirroredOfferId) {
    setMirroredOfferId(currentId)
    setEditDraft(offer ? buildEditDraft(offer) : null)
    setEditValidationError(null)
  }

  const closeEditModal = () => {
    setEditValidationError(null)
    patchOfferMutation.reset()
    onClose()
  }

  const handleSaveEdit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editDraft) return
    setEditValidationError(null)

    const shelfVal = parseOptionalInt(editDraft.shelfPrice)
    const memberVal = parseOptionalInt(editDraft.memberPrice)
    const pwpVal = parseOptionalInt(editDraft.pwpMinSpendIdr)

    if (shelfVal === 'invalid' || memberVal === 'invalid' || pwpVal === 'invalid') {
      setEditValidationError(t('admin.liveOffersEditInvalidNumber'))
      return
    }

    const prices: NonNullable<AdminPatchLiveOfferBody['prices']> = []
    if (shelfVal !== null) {
      prices.push({
        basis: 'shelf',
        amountIdr: shelfVal,
        perUnitBasis: editDraft.shelfPerUnitBasis.trim() || null,
      })
    }
    if (memberVal !== null) {
      prices.push({
        basis: 'member',
        amountIdr: memberVal,
        perUnitBasis: editDraft.memberPerUnitBasis.trim() || null,
      })
    }

    const body: AdminPatchLiveOfferBody = {
      memberRequired: editDraft.memberRequired,
      pwpMinSpendIdr: pwpVal,
      promoLabels: editDraft.promoLabels
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      paymentOrChannelCondition: editDraft.paymentOrChannelCondition.trim() || null,
      regionalNote: editDraft.regionalNote.trim() || null,
    }
    if (prices.length > 0) body.prices = prices
    if (editDraft.validFrom.trim()) body.validFrom = editDraft.validFrom.trim()
    if (editDraft.validUntilInclusive.trim()) {
      body.validUntilInclusive = editDraft.validUntilInclusive.trim()
    }

    try {
      await patchOfferMutation.mutateAsync({ offerId: editDraft.offerId, body })
      patchOfferMutation.reset()
      onSuccess()
      onClose()
    } catch {
      // Error surfaced inside edit modal via patchOfferMutation.error
    }
  }

  return (
    <ModalDialog
      open={offer !== null && editDraft !== null}
      onClose={closeEditModal}
      title={t('admin.liveOffersEditTitle')}
      description={
        editDraft ? `${editDraft.productLabel} — ${t('admin.liveOffersEditDesc')}` : undefined
      }
      closeDisabled={patchOfferMutation.isPending}
      className="max-w-xl"
    >
      {editDraft ? (
        <form
          data-testid="live-offer-edit-form"
          onSubmit={(e) => void handleSaveEdit(e)}
          className="space-y-3 text-xs"
        >
          {editValidationError ? (
            <p
              role="alert"
              className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 font-bold text-danger"
            >
              {editValidationError}
            </p>
          ) : null}
          {patchOfferMutation.isError ? (
            <p
              role="alert"
              data-testid="live-offer-edit-error"
              className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 font-bold text-danger"
            >
              {patchOfferMutation.error.status === 409
                ? t('admin.liveOffersEditConflict')
                : patchOfferMutation.error.message}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-bold text-ink-2">{t('admin.shelfPriceLabel')}</span>
              <input
                type="number"
                min={0}
                value={editDraft.shelfPrice}
                onChange={(e) => setEditDraft({ ...editDraft, shelfPrice: e.target.value })}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-ink-2">{t('admin.memberPriceLabel')}</span>
              <input
                type="number"
                min={0}
                value={editDraft.memberPrice}
                onChange={(e) => setEditDraft({ ...editDraft, memberPrice: e.target.value })}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-ink-2">{t('admin.validFromLabel')}</span>
              <input
                type="text"
                placeholder="YYYY-MM-DD"
                value={editDraft.validFrom}
                onChange={(e) => setEditDraft({ ...editDraft, validFrom: e.target.value })}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-bold text-ink-2">{t('admin.validUntilLabel')}</span>
              <input
                type="text"
                placeholder="YYYY-MM-DD"
                value={editDraft.validUntilInclusive}
                onChange={(e) =>
                  setEditDraft({ ...editDraft, validUntilInclusive: e.target.value })
                }
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
              />
            </label>
          </div>

          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 font-bold text-ink">
            <input
              type="checkbox"
              checked={editDraft.memberRequired}
              onChange={(e) => setEditDraft({ ...editDraft, memberRequired: e.target.checked })}
              className="h-4 w-4 accent-berry"
            />
            <span>{t('admin.memberRequiredLabel')}</span>
          </label>

          <label className="block space-y-1">
            <span className="font-bold text-ink-2">{t('admin.liveOffersEditPwpLabel')}</span>
            <input
              type="number"
              min={0}
              value={editDraft.pwpMinSpendIdr}
              onChange={(e) => setEditDraft({ ...editDraft, pwpMinSpendIdr: e.target.value })}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-bold text-ink-2">{t('admin.promoLabelsLabel')}</span>
            <input
              type="text"
              value={editDraft.promoLabels}
              onChange={(e) => setEditDraft({ ...editDraft, promoLabels: e.target.value })}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-bold text-ink-2">{t('admin.paymentConditionLabel')}</span>
            <input
              type="text"
              maxLength={240}
              value={editDraft.paymentOrChannelCondition}
              onChange={(e) =>
                setEditDraft({ ...editDraft, paymentOrChannelCondition: e.target.value })
              }
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-bold text-ink-2">{t('admin.regionalNoteLabel')}</span>
            <input
              type="text"
              maxLength={240}
              value={editDraft.regionalNote}
              onChange={(e) => setEditDraft({ ...editDraft, regionalNote: e.target.value })}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
            />
          </label>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={patchOfferMutation.isPending}
              onClick={closeEditModal}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              data-testid="live-offer-edit-save"
              disabled={patchOfferMutation.isPending}
              className="min-h-[44px] rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
            >
              {t('admin.liveOffersEditSave')}
            </button>
          </div>
        </form>
      ) : null}
    </ModalDialog>
  )
}

export interface LiveOfferHideModalProps {
  offer: EditableLiveOffer | null
  onClose: () => void
  onSuccess: () => void
}

/**
 * Shared accessible confirmation modal for hiding/withdrawing a live offer.
 */
export function LiveOfferHideModal({ offer, onClose, onSuccess }: LiveOfferHideModalProps) {
  const { t } = useTranslation()
  const hideOfferMutation = useHideLiveOfferMutation()
  const [mirroredOfferId, setMirroredOfferId] = useState<string | null>(null)
  const [hideNotes, setHideNotes] = useState('')

  const currentId = offer?.offerId ?? null
  if (currentId !== mirroredOfferId) {
    setMirroredOfferId(currentId)
    setHideNotes('')
  }

  const closeHideModal = () => {
    setHideNotes('')
    hideOfferMutation.reset()
    onClose()
  }

  const handleConfirmHide = async () => {
    if (!offer) return
    try {
      await hideOfferMutation.mutateAsync({
        offerId: offer.offerId,
        notes: hideNotes.trim() || undefined,
      })
      hideOfferMutation.reset()
      setHideNotes('')
      onSuccess()
      onClose()
    } catch {
      // Error surfaced inside hide modal via hideOfferMutation.error
    }
  }

  return (
    <ModalDialog
      open={offer !== null}
      onClose={closeHideModal}
      title={t('admin.liveOffersHideTitle')}
      description={
        offer
          ? `${[offer.productBrand, offer.productName].filter(Boolean).join(' ')} — ${t('admin.liveOffersHideDesc')}`
          : undefined
      }
      closeDisabled={hideOfferMutation.isPending}
    >
      {offer ? (
        <div data-testid="live-offer-hide-dialog" className="space-y-4 text-xs">
          {hideOfferMutation.isError ? (
            <p
              role="alert"
              className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 font-bold text-danger"
            >
              {hideOfferMutation.error.message}
            </p>
          ) : null}

          <label className="block space-y-1">
            <span className="font-bold text-ink-2">{t('admin.liveOffersHideNotesLabel')}</span>
            <textarea
              rows={2}
              maxLength={500}
              value={hideNotes}
              onChange={(e) => setHideNotes(e.target.value)}
              className="w-full rounded-xl border border-line-control bg-surface px-3 py-2 text-sm text-ink"
            />
          </label>

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={hideOfferMutation.isPending}
              onClick={closeHideModal}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              data-testid="live-offer-hide-confirm"
              disabled={hideOfferMutation.isPending}
              onClick={() => void handleConfirmHide()}
              className="min-h-[44px] rounded-xl bg-danger px-4 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50"
            >
              {t('admin.liveOffersHideConfirm')}
            </button>
          </div>
        </div>
      ) : null}
    </ModalDialog>
  )
}
