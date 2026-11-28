import { describe, expect, test } from 'bun:test'
import { generateOpenApiDocuments } from './openapi'

describe('openapi documents', () => {
  test('the committed documents match the generator output', async () => {
    const generated = await generateOpenApiDocuments()
    for (const name of ['web-api', 'internal'] as const) {
      const path = `${import.meta.dir}/../../openapi/${name}.json`
      // The committed file is JSON.stringify of the generated document, which
      // drops undefined-valued and function-valued keys; Bun's toEqual counts
      // them, so compare the generator's serialized form.
      expect(JSON.parse(JSON.stringify(generated[name]))).toEqual(await Bun.file(path).json())
    }
  })
})
