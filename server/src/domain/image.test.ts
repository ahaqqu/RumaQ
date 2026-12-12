import { describe, expect, test } from 'bun:test'
import { inspectImageBytes, validateProductImageDimensions } from './image'

function makePng(width: number, height: number, totalBytes = 64): Uint8Array {
  const buf = new Uint8Array(totalBytes)
  // PNG signature
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  // IHDR length = 13
  buf.set([0x00, 0x00, 0x00, 0x0d], 8)
  // IHDR
  buf.set([0x49, 0x48, 0x44, 0x52], 12)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

function makeJpeg(width: number, height: number, totalBytes = 64): Uint8Array {
  const buf = new Uint8Array(totalBytes)
  // SOI + APP0 (length 16) + SOF0 (length 11)
  buf[0] = 0xff
  buf[1] = 0xd8
  buf[2] = 0xff
  buf[3] = 0xe0
  buf[4] = 0x00
  buf[5] = 0x10
  // SOF0 at offset 20
  buf[20] = 0xff
  buf[21] = 0xc0
  buf[22] = 0x00
  buf[23] = 0x0b
  buf[24] = 8 // precision
  buf[25] = (height >> 8) & 0xff
  buf[26] = height & 0xff
  buf[27] = (width >> 8) & 0xff
  buf[28] = width & 0xff
  return buf
}

function makeWebpVp8x(width: number, height: number, totalBytes = 64): Uint8Array {
  const buf = new Uint8Array(totalBytes)
  buf.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  const view = new DataView(buf.buffer)
  view.setUint32(4, totalBytes - 8, true)
  buf.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  buf.set([0x56, 0x50, 0x38, 0x58], 12) // VP8X
  view.setUint32(16, 10, true)
  const wMinus1 = width - 1
  const hMinus1 = height - 1
  buf[24] = wMinus1 & 0xff
  buf[25] = (wMinus1 >> 8) & 0xff
  buf[26] = (wMinus1 >> 16) & 0xff
  buf[27] = hMinus1 & 0xff
  buf[28] = (hMinus1 >> 8) & 0xff
  buf[29] = (hMinus1 >> 16) & 0xff
  return buf
}

function makeWebpVp8(width: number, height: number, totalBytes = 64): Uint8Array {
  const buf = new Uint8Array(totalBytes)
  buf.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  const view = new DataView(buf.buffer)
  view.setUint32(4, totalBytes - 8, true)
  buf.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  buf.set([0x56, 0x50, 0x38, 0x20], 12) // 'VP8 '
  view.setUint32(16, 10, true)
  // Keyframe frame tag (bit 0 = 0), then 0x9d 0x01 0x2a
  buf[20] = 0x00
  buf[23] = 0x9d
  buf[24] = 0x01
  buf[25] = 0x2a
  buf[26] = width & 0xff
  buf[27] = (width >> 8) & 0x3f
  buf[28] = height & 0xff
  buf[29] = (height >> 8) & 0x3f
  return buf
}

function makeWebpVp8l(width: number, height: number, totalBytes = 64): Uint8Array {
  const buf = new Uint8Array(totalBytes)
  buf.set([0x52, 0x49, 0x46, 0x46], 0)
  const view = new DataView(buf.buffer)
  view.setUint32(4, totalBytes - 8, true)
  buf.set([0x57, 0x45, 0x42, 0x50], 8)
  buf.set([0x56, 0x50, 0x38, 0x4c], 12) // VP8L
  view.setUint32(16, 5, true)
  buf[20] = 0x2f
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
  view.setUint32(21, packed >>> 0, true)
  return buf
}

describe('domain image magic-byte and dimension parser', () => {
  test('parses PNG, JPEG, and WebP (VP8, VP8L, VP8X) magic bytes and dimensions', () => {
    expect(inspectImageBytes(makePng(800, 600))).toEqual({
      mimeType: 'image/png',
      width: 800,
      height: 600,
    })
    expect(inspectImageBytes(makeJpeg(1024, 768))).toEqual({
      mimeType: 'image/jpeg',
      width: 1024,
      height: 768,
    })
    expect(inspectImageBytes(makeWebpVp8x(640, 480))).toEqual({
      mimeType: 'image/webp',
      width: 640,
      height: 480,
    })
    expect(inspectImageBytes(makeWebpVp8(500, 500))).toEqual({
      mimeType: 'image/webp',
      width: 500,
      height: 500,
    })
    expect(inspectImageBytes(makeWebpVp8l(400, 300))).toEqual({
      mimeType: 'image/webp',
      width: 400,
      height: 300,
    })
  })

  test('rejects HTML, SVG, GIF, and truncated payloads', () => {
    expect(
      inspectImageBytes(new TextEncoder().encode('<html><body>not image</body></html>'))
    ).toBeNull()
    expect(
      inspectImageBytes(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))
    ).toBeNull()
    expect(inspectImageBytes(new TextEncoder().encode('GIF89a\x01\x00\x01\x00'))).toBeNull()
    expect(inspectImageBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(inspectImageBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull()
  })

  test('validates dimension bounds (200..4096) and aspect ratio (0.33..3.0)', () => {
    expect(validateProductImageDimensions(200, 200)).toBe(true)
    expect(validateProductImageDimensions(4096, 4096)).toBe(true)
    expect(validateProductImageDimensions(900, 300)).toBe(true) // 3.0
    expect(validateProductImageDimensions(300, 900)).toBe(true) // 0.3333...

    expect(validateProductImageDimensions(199, 400)).toBe(false)
    expect(validateProductImageDimensions(400, 199)).toBe(false)
    expect(validateProductImageDimensions(4097, 1000)).toBe(false)
    expect(validateProductImageDimensions(1000, 4097)).toBe(false)
    expect(validateProductImageDimensions(901, 300)).toBe(false) // > 3.0
    expect(validateProductImageDimensions(200, 700)).toBe(false) // < 0.33
  })
})
