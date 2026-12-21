import { test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'

const read = (file: string) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const known = [...read('docs/use-cases.md').matchAll(/\*\*(UC-KANBAN-\d+)\*\*/g)].map(m => m[1]!)
const covered = new Set<string>()
const files = new Map<string, string[][]>()
for (const name of readdirSync(new URL('../behaviour/', import.meta.url)).filter(n => n.endsWith('.feature'))) {
  const [title, ...blocks] = read('behaviour/' + name).trim().split(/\n\s*\n/)
  if (!title?.startsWith('Feature: ') || !blocks.length) throw Error(name)
  files.set(name, blocks.map(block => {
    const [tag, scenario, given, when, then, ...extra] = block.split('\n').map(s => s.trim())
    const id = tag?.slice(1)
    if (!tag?.startsWith('@') || !id || !known.includes(id) || !scenario?.startsWith('Scenario: ') ||
        !given?.startsWith('Given ') || !when?.startsWith('When ') || !then?.startsWith('Then ') || extra.length)
      throw Error(block)
    covered.add(id)
    return [scenario, given, when, then]
  }))
}
if (!known.length || known.some(id => !covered.has(id))) throw Error('Missing Kanban scenario')

// This protocol version predates testing/gherkin. Bind exact sentences in the suite owning the fixtures.
export function feature<W>(file: string, world: () => W, steps: Record<string, (w: W) => unknown>) {
  const unused = new Set(Object.keys(steps))
  for (const [title, ...lines] of files.get(file)!) {
    for (const line of lines) {
      if (!Object.hasOwn(steps, line)) throw Error(line)
      unused.delete(line)
    }
    test(title!, async () => {
      const w = world()
      for (const line of lines) await steps[line]!(w)
    })
  }
  if (unused.size) throw Error([...unused].join(', '))
}
