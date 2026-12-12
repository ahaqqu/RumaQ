// Pure binary image header inspection (magic bytes + dimensions) with zero
// external imports (architecture rule R2). Never trusts HTTP Content-Type.

export const MIN_PRODUCT_IMAGE_BYTES = 2 * 1024
export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024
export const MIN_PRODUCT_IMAGE_DIM = 200
export const MAX_PRODUCT_IMAGE_DIM = 4096
export const MIN_PRODUCT_IMAGE_ASPECT = 0.33
export const MAX_PRODUCT_IMAGE_ASPECT = 3.0

export type InspectedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp'

export interface InspectedImageInfo {
  mimeType: InspectedImageMimeType
  width: number
  height: number
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! << 8) | bytes[offset + 1]!
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  )
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  )
}

function inspectPng(bytes: Uint8Array): InspectedImageInfo | null {
  if (bytes.length < 24) return null
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return null
  }
  // IHDR chunk must appear immediately at offset 8 with length >= 13.
  const ihdrLen = readUint32BE(bytes, 8)
  if (
    ihdrLen < 13 ||
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return null
  }
  const width = readUint32BE(bytes, 16)
  const height = readUint32BE(bytes, 20)
  if (width <= 0 || height <= 0) return null
  return { mimeType: 'image/png', width, height }
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

function inspectJpeg(bytes: Uint8Array): InspectedImageInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return null
  }
  let offset = 2
  while (offset < bytes.length) {
    // Skip 0xFF padding before marker code.
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1
    }
    if (offset >= bytes.length) return null
    const marker = bytes[offset]!
    offset += 1

    // Standalone markers with no length field.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue
    }
    // EOI or SOS before any SOF frame -> invalid / no dimensions.
    if (marker === 0xd9 || marker === 0xda) {
      return null
    }
    if (offset + 2 > bytes.length) return null
    const segmentLen = readUint16BE(bytes, offset)
    if (segmentLen < 2 || offset + segmentLen > bytes.length) return null

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLen < 7) return null
      const height = readUint16BE(bytes, offset + 3)
      const width = readUint16BE(bytes, offset + 5)
      if (width <= 0 || height <= 0) return null
      return { mimeType: 'image/jpeg', width, height }
    }
    offset += segmentLen
  }
  return null
}

function isFourCC(bytes: Uint8Array, offset: number, tag: string): boolean {
  return (
    bytes[offset] === tag.charCodeAt(0) &&
    bytes[offset + 1] === tag.charCodeAt(1) &&
    bytes[offset + 2] === tag.charCodeAt(2) &&
    bytes[offset + 3] === tag.charCodeAt(3)
  )
}

function inspectWebp(bytes: Uint8Array): InspectedImageInfo | null {
  if (bytes.length < 20) return null
  if (!isFourCC(bytes, 0, 'RIFF') || !isFourCC(bytes, 8, 'WEBP')) {
    return null
  }
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const chunkSize = readUint32LE(bytes, offset + 4)
    const payloadOffset = offset + 8
    if (payloadOffset + chunkSize > bytes.length) return null

    if (isFourCC(bytes, offset, 'VP8 ')) {
      if (chunkSize < 10) return null
      // Frame tag bit 0 == 0 indicates keyframe; start code 0x9d 0x01 0x2a at +3..+5.
      if (
        (bytes[payloadOffset]! & 0x01) !== 0 ||
        bytes[payloadOffset + 3] !== 0x9d ||
        bytes[payloadOffset + 4] !== 0x01 ||
        bytes[payloadOffset + 5] !== 0x2a
      ) {
        return null
      }
      const width = (bytes[payloadOffset + 6]! | (bytes[payloadOffset + 7]! << 8)) & 0x3fff
      const height = (bytes[payloadOffset + 8]! | (bytes[payloadOffset + 9]! << 8)) & 0x3fff
      if (width <= 0 || height <= 0) return null
      return { mimeType: 'image/webp', width, height }
    }

    if (isFourCC(bytes, offset, 'VP8L')) {
      if (chunkSize < 5 || bytes[payloadOffset] !== 0x2f) return null
      const bits = readUint32LE(bytes, payloadOffset + 1)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >>> 14) & 0x3fff) + 1
      return { mimeType: 'image/webp', width, height }
    }

    if (isFourCC(bytes, offset, 'VP8X')) {
      if (chunkSize < 10) return null
      const width =
        1 +
        (bytes[payloadOffset + 4]! |
          (bytes[payloadOffset + 5]! << 8) |
          (bytes[payloadOffset + 6]! << 16))
      const height =
        1 +
        (bytes[payloadOffset + 7]! |
          (bytes[payloadOffset + 8]! << 8) |
          (bytes[payloadOffset + 9]! << 16))
      return { mimeType: 'image/webp', width, height }
    }

    const paddedSize = chunkSize + (chunkSize & 1)
    offset = payloadOffset + paddedSize
  }
  return null
}

/**
 * Inspects raw bytes for JPEG, PNG, or WebP magic bytes and parses dimensions
 * from the container header. Returns `null` for unsupported or malformed payloads.
 */
export function inspectImageBytes(bytes: Uint8Array): InspectedImageInfo | null {
  return inspectPng(bytes) ?? inspectJpeg(bytes) ?? inspectWebp(bytes)
}

/** Validates image dimensions (`200..4096`) and aspect ratio (`0.33..3.0`). */
export function validateProductImageDimensions(width: number, height: number): boolean {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < MIN_PRODUCT_IMAGE_DIM ||
    width > MAX_PRODUCT_IMAGE_DIM ||
    height < MIN_PRODUCT_IMAGE_DIM ||
    height > MAX_PRODUCT_IMAGE_DIM
  ) {
    return false
  }
  const aspect = width / height
  return aspect >= MIN_PRODUCT_IMAGE_ASPECT && aspect <= MAX_PRODUCT_IMAGE_ASPECT
}
