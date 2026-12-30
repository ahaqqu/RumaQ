import { describe, expect, it } from 'bun:test'
import { parse } from '@babel/parser'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// The kernel's one boundary: `valibot` is its only dependency, and a
// relative import never leaves the kernel. The architecture test's R2
// rule is the package-wide guard; this is the kernel-local one the R3
// issue asks for, and it proves it fires on synthetic sources so a
// checker that cannot see imports cannot pass.

const CONTRACT_DIR = import.meta.dir

function importSpecifiers(text: string): string[] {
  const specifiers: string[] = []
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (typeof node !== 'object' || node === null) return
    const n = node as Record<string, unknown>
    switch (n.type) {
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration': {
        const source = n.source as { value?: unknown } | undefined
        if (typeof source?.value === 'string') specifiers.push(source.value)
        break
      }
      case 'CallExpression': {
        const callee = n.callee as { type?: string; name?: string } | undefined
        const args = Array.isArray(n.arguments)
          ? (n.arguments as { type?: string; value?: unknown }[])
          : []
        const first = args[0]
        if (
          (callee?.type === 'Import' || callee?.name === 'require') &&
          first?.type === 'StringLiteral' &&
          typeof first.value === 'string'
        ) {
          specifiers.push(first.value)
        }
        break
      }
    }
    for (const value of Object.values(n)) visit(value)
  }
  visit(parse(text, { sourceType: 'module', plugins: ['typescript'] }))
  return specifiers
}

function violationsOf(text: string): string[] {
  const violations: string[] = []
  for (const specifier of importSpecifiers(text)) {
    if (specifier === 'valibot') continue
    if (specifier.startsWith('./')) {
      if (specifier.split('/').includes('..')) {
        violations.push(`'${specifier}' leaves the kernel`)
      } else if (!existsSync(join(CONTRACT_DIR, `${specifier.replace(/\.ts$/, '')}.ts`))) {
        violations.push(`'${specifier}' resolves to no kernel file`)
      }
      continue
    }
    violations.push(`'${specifier}' is imported — the kernel imports valibot only`)
  }
  return violations
}

function kernelSourceFiles(): { file: string; text: string }[] {
  return readdirSync(CONTRACT_DIR, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.d.ts') &&
        !entry.name.endsWith('.test.ts')
    )
    .map((entry) => ({
      file: entry.name,
      text: readFileSync(join(CONTRACT_DIR, entry.name), 'utf8'),
    }))
}

describe('the kernel imports valibot only', () => {
  it('flags a module, a builtin and an escape on synthetic sources', () => {
    expect(violationsOf("import { serve } from 'hono'\nexport const h = serve\n")).toEqual([
      "'hono' is imported — the kernel imports valibot only",
    ])
    expect(
      violationsOf("import { readFileSync } from 'node:fs'\nexport const r = readFileSync\n")
    ).toEqual(["'node:fs' is imported — the kernel imports valibot only"])
    expect(
      violationsOf("import { rules } from './../domain/rules'\nexport const y = rules\n")
    ).toEqual(["'./../domain/rules' leaves the kernel"])
  })

  it('accepts the kernel own import shapes on synthetic sources', () => {
    expect(
      violationsOf("import { picklist } from 'valibot'\nexport const s = picklist(['a'])\n")
    ).toEqual([])
    expect(
      violationsOf("import { canTransition } from './machine'\nexport const c = canTransition\n")
    ).toEqual([])
  })

  it('every kernel source file imports valibot and nothing else', () => {
    const files = kernelSourceFiles()
    const planned = [
      'machine.ts',
      'runs.ts',
      'campaigns.ts',
      'offers.ts',
      'publication.ts',
      'sources.ts',
      'prices.ts',
      'dispositions.ts',
      'market-benchmarks.ts',
      'wire.ts',
      'index.ts',
    ]
    for (const name of planned) {
      expect(files.some((entry) => entry.file === name)).toBe(true)
    }
    for (const { text } of files) {
      expect(violationsOf(text)).toEqual([])
    }
  })
})
