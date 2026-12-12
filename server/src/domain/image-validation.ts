// Pure magic-byte and dimension validation for manual product photo uploads
// (zero DB/env/platform/external imports, Rule R2).

export const MAX_MANUAL_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MiB
export const ALLOWED_MANUAL_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type AllowedImageMime = (typeof ALLOWED_MANUAL_IMAGE_MIMES)[number]

const MAX_IMAGE_DIMENSION = 16384
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i] ?? 0)
  }
  return out
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  )
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16)
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  )
}

export function sniffImageMime(bytes: Uint8Array): AllowedImageMime | null {
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') {
    return 'image/webp'
  }
  return null
}

function validDims(width: number, height: number): { width: number; height: number } | null {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION
  ) {
    return null
  }
  return { width, height }
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || asciiAt(bytes, 12, 4) !== 'IHDR') {
    return null
  }
  const width = readUint32BE(bytes, 16)
  const height = readUint32BE(bytes, 20)
  return validDims(width, height)
}

function parseWebpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 16) return null
  const chunk = asciiAt(bytes, 12, 4)
  if (chunk === 'VP8 ') {
    if (bytes.length < 30) return null
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null
    const width = ((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff
    const height = ((bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8)) & 0x3fff
    return validDims(width, height)
  }
  if (chunk === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null
    const bits = readUint32LE(bytes, 21)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >>> 14) & 0x3fff) + 1
    return validDims(width, height)
  }
  if (chunk === 'VP8X') {
    if (bytes.length < 30) return null
    const width = readUint24LE(bytes, 24) + 1
    const height = readUint24LE(bytes, 27) + 1
    return validDims(width, height)
  }
  return null
}

function isJpegSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  )
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) break
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1
    }
    if (offset >= bytes.length) break
    const marker = bytes[offset]!
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 1
      continue
    }
    if (offset + 3 >= bytes.length) break
    const segmentLength = readUint16BE(bytes, offset + 1)
    if (segmentLength < 2 || offset + 1 + segmentLength > bytes.length) break
    if (isJpegSofMarker(marker)) {
      if (segmentLength < 7 || offset + 8 >= bytes.length) break
      const height = readUint16BE(bytes, offset + 4)
      const width = readUint16BE(bytes, offset + 6)
      return validDims(width, height)
    }
    offset += 1 + segmentLength
  }
  return null
}

export function parseImageDimensions(
  bytes: Uint8Array,
  mimeType: AllowedImageMime
): { width: number; height: number } | null {
  switch (mimeType) {
    case 'image/png':
      return parsePngDimensions(bytes)
    case 'image/webp':
      return parseWebpDimensions(bytes)
    case 'image/jpeg':
      return parseJpegDimensions(bytes)
  }
}

export type ImageValidationResult =
  | { ok: true; mimeType: AllowedImageMime; width: number; height: number }
  | {
      ok: false
      reason: 'empty' | 'too_large' | 'unsupported_media_type' | 'invalid_dimensions'
      message: string
    }

export function validateManualProductImage(
  bytes: Uint8Array,
  declaredMimeType?: string | null
): ImageValidationResult {
  if (bytes.byteLength === 0) {
    return { ok: false, reason: 'empty', message: 'Image payload must not be empty.' }
  }
  if (bytes.byteLength > MAX_MANUAL_IMAGE_BYTES) {
    return {
      ok: false,
      reason: 'too_large',
      message: `Image exceeds maximum size of ${MAX_MANUAL_IMAGE_BYTES} bytes (5 MiB).`,
    }
  }
  const sniffed = sniffImageMime(bytes)
  if (sniffed === null) {
    return {
      ok: false,
      reason: 'unsupported_media_type',
      message: 'Unrecognized image magic bytes. Supported formats: JPEG, PNG, WebP.',
    }
  }
  const normalizedDeclared = declaredMimeType?.split(';')[0]?.trim().toLowerCase()
  if (
    normalizedDeclared &&
    normalizedDeclared !== 'application/octet-stream' &&
    normalizedDeclared !== sniffed
  ) {
    return {
      ok: false,
      reason: 'unsupported_media_type',
      message: `Declared media type (${normalizedDeclared}) does not match file signature (${sniffed}).`,
    }
  }
  const dims = parseImageDimensions(bytes, sniffed)
  if (dims === null) {
    return {
      ok: false,
      reason: 'invalid_dimensions',
      message: 'Could not determine valid image dimensions from image header.',
    }
  }
  return { ok: true, mimeType: sniffed, width: dims.width, height: dims.height }
}
