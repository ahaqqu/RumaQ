import { useState } from 'react'
import { Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  useManualProductImageMutation,
  validateProductImageFile,
  type AdminTaskDetailDto,
} from '../../lib/admin-queries'

export interface ManualProductImageCardProps {
  product: NonNullable<AdminTaskDetailDto['product']>
  taskId: string
}

/**
 * Manual product photo upload fallback (<= 5 MiB JPEG/PNG/WebP with client-side pre-check).
 * Mirrors image to public R2 via POST /api/admin/products/:productId/image.
 */
export function ManualProductImageCard({ product, taskId }: ManualProductImageCardProps) {
  const { t } = useTranslation()
  const uploadMutation = useManualProductImageMutation(taskId)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [imageKind, setImageKind] = useState<'exact_packshot' | 'illustrative_placeholder'>(
    product.brand ? 'exact_packshot' : 'illustrative_placeholder'
  )
  const [sourceBrand, setSourceBrand] = useState(product.brand ?? '')
  const [clientError, setClientError] = useState<string | null>(null)
  const [uploadSuccess, setUploadSuccess] = useState(false)

  const handleFileChange = (file: File | null) => {
    setClientError(null)
    setUploadSuccess(false)
    if (!file) {
      setSelectedFile(null)
      return
    }
    const validation = validateProductImageFile(file)
    if (!validation.ok) {
      setSelectedFile(null)
      setClientError(
        validation.reason === 'too_large'
          ? t('admin.manualUploadSizeError')
          : t('admin.manualUploadTypeError')
      )
      return
    }
    setSelectedFile(file)
  }

  const handleUpload = async () => {
    if (!selectedFile) return
    setClientError(null)
    setUploadSuccess(false)
    try {
      await uploadMutation.mutateAsync({
        productId: product.id,
        file: selectedFile,
        imageKind,
        expectedVersion: product.version,
        sourceBrand: sourceBrand.trim() || undefined,
      })
      setSelectedFile(null)
      setUploadSuccess(true)
    } catch {
      // Error surfaced via uploadMutation.error
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface-2/60 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
          {t('admin.manualUploadHeading')}
        </h4>
        {product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt={product.name}
            className="h-10 w-10 rounded-lg border border-line bg-surface object-contain"
          />
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block space-y-1 text-xs">
          <span className="font-bold text-ink-2">JPEG / PNG / WebP</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
            className="block min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-2.5 py-2 text-xs text-ink"
          />
        </label>

        <label className="block space-y-1 text-xs">
          <span className="font-bold text-ink-2">Image kind</span>
          <select
            value={imageKind}
            onChange={(e) =>
              setImageKind(e.target.value as 'exact_packshot' | 'illustrative_placeholder')
            }
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-xs font-semibold text-ink"
          >
            <option value="exact_packshot">{t('admin.imageKindExact')}</option>
            <option value="illustrative_placeholder">{t('admin.imageKindIllustrative')}</option>
          </select>
        </label>
      </div>

      <label className="block space-y-1 text-xs">
        <span className="font-bold text-ink-2">{t('admin.identityBrandLabel')}</span>
        <input
          type="text"
          value={sourceBrand}
          onChange={(e) => setSourceBrand(e.target.value)}
          className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-xs font-semibold text-ink"
        />
      </label>

      {clientError ? (
        <p
          role="alert"
          className="rounded-lg bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
        >
          {clientError}
        </p>
      ) : null}
      {uploadMutation.isError ? (
        <p
          role="alert"
          className="rounded-lg bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
        >
          {uploadMutation.error.message}
        </p>
      ) : null}
      {uploadSuccess ? (
        <p
          role="status"
          className="rounded-lg bg-emerald-soft px-3 py-2 text-xs font-bold text-emerald-ink"
        >
          {t('admin.manualUploadSuccess')}
        </p>
      ) : null}

      <button
        type="button"
        disabled={!selectedFile || uploadMutation.isPending}
        onClick={() => void handleUpload()}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
      >
        <Upload className="h-4 w-4" aria-hidden="true" />
        <span>{t('admin.manualUploadButton')}</span>
      </button>
    </div>
  )
}
