import { describe, expect, test } from 'bun:test'
import { generateOpenApiDocuments } from './openapi'

// Minimal shape of a converted OpenAPI response schema, used to prove the
// generator emitted real OpenAPI schemas instead of valibot internals.
type DocumentWithHealthz = {
  paths: {
    '/healthz': {
      get: { responses: { 200: { content: { 'application/json': { schema: { type: string } } } } } }
    }
  }
}

describe('openapi documents', () => {
  test('the committed documents match the generator output', async () => {
    const generated = await generateOpenApiDocuments()
    for (const name of ['web-api', 'internal'] as const) {
      const path = `${import.meta.dir}/../../openapi/${name}.json`
      // The committed file is JSON.stringify of the generated document, which
      // drops undefined-valued and function-valued keys; Bun's toEqual counts
      // them, so compare the generator's serialized form.
      expect(JSON.parse(JSON.stringify(generated[name]))).toEqual(await Bun.file(path).json())
      // hono-openapi only converts schemas wrapped in its resolver(); raw
      // valibot schemas leak internals like "~standard" and "kind":"schema".
      const serialized = JSON.stringify(generated[name])
      expect(serialized).not.toContain('~standard')
      expect(serialized).not.toContain('"kind":"schema"')
    }
    const healthz = generated['web-api'] as DocumentWithHealthz
    expect(
      healthz.paths['/healthz'].get.responses[200].content['application/json'].schema.type
    ).toBe('object')
  })
})
