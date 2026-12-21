import { afterEach, describe, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef, useState, type ComponentProps } from 'react'

import type { EpicPart, HeaderItem, TrackerRow } from 'kehikot-module-protocol'

import { Screen as Page, handlers } from '../src/app.tsx'
import { moveCard, noMoves, resetCard, DEFAULT_SETTINGS, type EpicMoves } from '../src/board/moves.ts'
import type { CardSeen } from '../src/board/seen.ts'
import type { Api, MoveSent } from '../src/wire/api.ts'
import type { Host, View } from '../src/wire/use-kehikot.ts'
import { EPIC, NOW, PART_NAMES, PART_REFS, ROWS } from './fixtures.ts'

afterEach(cleanup)

/**
 * The screen, with a host that keeps what it is told the way the protocol's `useHost` does:
 * `remember` updates `kept` for the next render (and still reaches the test's own `remember`), and
 * `read` gives the newest. A host handed in with a different `kept` — another kehikko — replaces it.
 */
function Screen(props: ComponentProps<typeof Page>) {
  const given = props.host.kept ?? null
  const [kept, setKept] = useState<View | null>(given)
  const newest = useRef<View | null>(given)
  const seen = useRef<View | null>(given)
  let shown = kept
  if (seen.current !== given) {
    seen.current = given
    newest.current = given
    shown = given
    setKept(given)
  }
  const host: Host = {
    ...props.host,
    kept: shown,
    read: () => ({ kept: newest.current }) as ReturnType<Host['read']>,
    remember: (next: View, after?: number) => {
      newest.current = next
      setKept(next)
      props.host.remember(next, after)
    },
  }
  return <Page {...props} host={host} />
}

const parts = (picked: string[] = []): EpicPart[] =>
  Object.entries(PART_REFS).map(([id, refs]) => ({ id, heading: PART_NAMES[id]!, refs, picked: picked.includes(id) }))

/** The host's reading, as `tracker.get` answers it: the epic names every stand-in ref but #7's closer. */
function reading(rows: TrackerRow[] = ROWS) {
  const answer = (found: TrackerRow[], missing: string[] = []) => ({
    at: '2026-10-24T11:00:00.000Z',
    refreshing: false,
    sources: [],
    rows: found,
    missing: missing.map((ref) => ({ ref, reason: 'pending' })),
  })
  return async (method: string, params?: Record<string, unknown>) => {
    if (method !== 'tracker.get') throw new Error(`not asked here: ${method}`)
    if (params?.epic) return answer(rows)
    const refs = (params?.refs as string[]) ?? []
    return answer(rows.filter((row) => refs.includes(row.ref)), refs.filter((ref) => !rows.some((row) => row.ref === ref)))
  }
}

function host(over: Partial<Host> = {}): Host {
  return {
    where: 'hosted',
    project: 'Demo',
    projectPath: '/work/demo',
    epic: EPIC,
    parts: parts(),
    theme: 'light',
    header: () => {},
    request: reading(),
    answers: ['tracker.get', 'tracker.refresh', 'address.open', 'state.set'],
    openAddress: async () => ({ outcome: 'opened' as const, by: 'kehikot.example' }) as never,
    refreshable: () => {},
    remember: () => {},
    kept: null,
    read: () => ({ kept: null }) as ReturnType<Host['read']>,
    tracker: { at: '2026-10-24T11:00:00.000Z', refreshing: false },
    content: '',
    ...over,
  }
}

function fakeApi(start: EpicMoves = noMoves()) {
  let moves = start
  const sent: Array<{ op: string; move?: MoveSent; ref?: string }> = []
  const seen: CardSeen[][] = []
  const changes: Array<() => void> = []
  const reads = { count: 0 }
  const api: Api = {
    read: async () => (reads.count++, { moves, settings: DEFAULT_SETTINGS }),
    /* As the stream does: once as it opens, then at each change the test sends. */
    changes: (_project, onChange) => {
      changes.push(onChange)
      onChange()
      return () => void changes.splice(changes.indexOf(onChange), 1)
    },
    move: async (_project, _epic, move) => {
      sent.push({ op: 'move', move })
      moves = moveCard(moves, { ...move, by: { kind: 'person' }, at: new Date(NOW).toISOString() }, move.refs, move.index)
      return moves
    },
    reset: async (_project, _epic, ref) => {
      sent.push({ op: 'reset', ref })
      moves = resetCard(moves, ref)
      return moves
    },
    resetAll: async () => {
      sent.push({ op: 'reset-all' })
      moves = noMoves()
      return moves
    },
    seen: async (_project, _epic, cards) => void seen.push(cards),
  }
  return { api, sent, seen, changes, reads, set: (next: EpicMoves) => void (moves = next) }
}

const column = (id: string) => document.querySelector<HTMLElement>(`[data-column="${id}"]`)!
const refsIn = (id: string) => [...column(id).querySelectorAll<HTMLElement>('[data-card]')].map((one) => one.dataset.card)
const card = (ref: string) => document.querySelector<HTMLElement>(`[data-card="${ref}"]`)!
const now = () => NOW

describe('the board', () => {
  test('the epic’s work in four columns, placed from what the trackers say', async () => {
    const { api } = fakeApi()
    render(<Screen host={host()} api={api} now={now} />)
    await waitFor(() => expect(refsIn('todo')).toEqual(['#12', 'gh#1']))
    expect(refsIn('progress')).toEqual(['gh#2', 'gh#5'])
    expect(refsIn('review')).toEqual(['!7', 'gh#4', 'gh#3'])
    expect(refsIn('done')).toEqual(['gh#6', 'gh#8'])
    expect(screen.getByText('1 finished more than 14 days ago is left off.')).toBeDefined()
    expect(screen.getByTestId('footnote').textContent).toContain('GitHub and GitLab are not changed')
  })

  test('a card says its number, type, title, labels and review in words, and its people by name', async () => {
    const { api } = fakeApi()
    render(<Screen host={host()} api={api} now={now} />)
    await waitFor(() => card('gh#4'))
    expect(card('gh#4').getAttribute('aria-label')).toBe('Pull request #4: CSV export. In In review. Review requested. Review requested')
    expect(within(card('gh#4')).getByText('CSV export')).toBeDefined()
    expect(within(card('gh#1')).getByText('p1')).toBeDefined()
    expect(within(card('gh#4')).getByLabelText('Reviewers: Hubot (asked to review)')).toBeDefined()
    expect(within(card('#12')).getByText('#12')).toBeDefined()
  })

  test('a title is drawn as text, never as markup', async () => {
    const { api } = fakeApi()
    const rows = [{ ...ROWS[0]!, title: '<b>bold</b>' }]
    render(<Screen host={host({ request: reading(rows) })} api={api} now={now} />)
    await waitFor(() => screen.getByText('<b>bold</b>'))
  })

  test('follows the parts picked, and says one sentence when they leave nothing', async () => {
    const { api } = fakeApi()
    render(<Screen host={host({ parts: parts(['docs']) })} api={api} now={now} />)
    await waitFor(() => expect(refsIn('review')).toEqual(['!7']))
    expect(refsIn('todo')).toEqual(['#12'])
    expect(refsIn('progress')).toEqual([])
    cleanup()
    const empty = [...parts(), { id: 'later', heading: 'Later', refs: ['gh#99'], picked: true }]
    render(<Screen host={host({ parts: empty })} api={api} now={now} />)
    await waitFor(() => screen.getByText('No card is in the picked part.'))
  })

  test('keeps the card the person is on in sight when the pick changes', async () => {
    const { api } = fakeApi()
    const { rerender } = render(<Screen host={host()} api={api} now={now} />)
    await waitFor(() => card('gh#1'))
    fireEvent.focus(card('gh#1'))
    rerender(<Screen host={host({ parts: parts(['docs']) })} api={api} now={now} />)
    await waitFor(() => expect(refsIn('todo')).toEqual(['#12', 'gh#1']))
    expect(refsIn('progress')).toEqual([])
  })

  test('tells its server every card it drew, before any part narrows them', async () => {
    const { api, seen } = fakeApi()
    render(<Screen host={host({ parts: parts(['docs']) })} api={api} now={now} />)
    await waitFor(() => expect(seen.at(-1)?.length).toBe(ROWS.length))
  })
})

describe('moving a card', () => {
  test('with the keyboard: Alt+→ moves it, marked as moved by you, and Put back puts it back', async () => {
    const { api, sent } = fakeApi()
    render(<Screen host={host()} api={api} now={now} />)
    await waitFor(() => card('gh#1'))
    card('gh#1').focus()
    fireEvent.keyDown(card('gh#1'), { key: 'ArrowRight', altKey: true })
    await waitFor(() => expect(refsIn('progress')).toContain('gh#1'))
    expect(sent[0]).toMatchObject({ op: 'move', move: { ref: 'gh#1', to: 'progress', tracked: 'todo' } })
    expect(within(card('gh#1')).getByText('Moved here by you')).toBeDefined()
    expect(screen.getByTestId('heard').textContent).toBe('#1 is in In progress. This board only: the tracker is not changed.')
    await waitFor(() => expect(document.activeElement).toBe(card('gh#1')))
    fireEvent.click(within(card('gh#1')).getByRole('button', { name: /Put #1 back in To do/ }))
    await waitFor(() => expect(refsIn('todo')).toContain('gh#1'))
    expect(sent.at(-1)).toEqual({ op: 'reset', ref: 'gh#1' })
  })

  test('with the keyboard: Alt+↓ moves it down its column, and the arrows alone move the focus', async () => {
    const { api, sent } = fakeApi()
    render(<Screen host={host()} api={api} now={now} />)
    await waitFor(() => card('!7'))
    card('!7').focus()
    fireEvent.keyDown(card('!7'), { key: 'ArrowDown' })
    await waitFor(() => expect(document.activeElement).toBe(card('gh#4')))
    fireEvent.keyDown(card('gh#4'), { key: 'ArrowRight' })
    await waitFor(() => expect(document.activeElement).toBe(card('gh#8')))
    fireEvent.keyDown(card('gh#8'), { key: 'ArrowUp', altKey: true })
    await waitFor(() => expect(refsIn('done')).toEqual(['gh#8', 'gh#6']))
    expect(sent.at(-1)?.move).toMatchObject({ ref: 'gh#8', to: 'done', index: 0 })
  })

  test('a move the server refuses puts the board back and says why', async () => {
    const { api } = fakeApi()
    api.move = async () => {
      throw new Error('The project folder is read-only.')
    }
    render(<Screen host={host()} api={api} now={now} />)
    await waitFor(() => card('gh#1'))
    fireEvent.keyDown(card('gh#1'), { key: 'ArrowRight', altKey: true })
    await waitFor(() => screen.getByText('The project folder is read-only.'))
    expect(refsIn('todo')).toContain('gh#1')
  })

  test('a move an agent made says so, from what the server holds', async () => {
    const moves = moveCard(noMoves(), { ref: 'gh#1', to: 'done', tracked: 'todo', by: { kind: 'agent', name: 'Claude Code' }, at: new Date(NOW).toISOString() }, [], 0)
    const { api } = fakeApi(moves)
    render(<Screen host={host()} api={api} now={now} />)
    await waitFor(() => expect(refsIn('done')).toContain('gh#1'))
    expect(within(card('gh#1')).getByText('Moved here by an agent (Claude Code)')).toBeDefined()
  })
})

describe('the page around the board', () => {
  test('pressing a card hands its address to the canvas', async () => {
    const opened: string[] = []
    const { api } = fakeApi()
    render(<Screen host={host({ openAddress: async (url) => (opened.push(url), { outcome: 'opened' }) as never })} api={api} now={now} />)
    await waitFor(() => card('gh#1'))
    fireEvent.click(card('gh#1'))
    await waitFor(() => expect(opened).toEqual(['https://github.com/example-org/demo/issues/1']))
    fireEvent.keyDown(card('gh#2'), { key: 'Enter' })
    await waitFor(() => expect(opened).toHaveLength(2))
  })

  test('narrow, one column at a time with a switcher', async () => {
    const { api } = fakeApi()
    render(<Screen host={host()} api={api} now={now} width={320} />)
    await waitFor(() => screen.getByRole('tablist', { name: 'Column' }))
    expect(document.querySelectorAll('[data-column]')).toHaveLength(1)
    expect(refsIn('todo')).toEqual(['#12', 'gh#1'])
    fireEvent.click(screen.getByRole('tab', { name: /In review/ }))
    await waitFor(() => expect(refsIn('review')).toEqual(['!7', 'gh#4', 'gh#3']))
    expect(column('todo')).toBeNull()
  })

  test('the header: declared on every change, and its presses change the view', async () => {
    const declared: HeaderItem[][] = []
    const bound = handlers()
    const { api } = fakeApi()
    const remembered: unknown[] = []
    render(<Screen host={host({ header: (items) => void declared.push(items as HeaderItem[]), remember: (view) => void remembered.push(view) })} api={api} now={now} handlers={bound} />)
    await waitFor(() => card('gh#1'))
    expect(declared.at(-1)?.map((item) => item.id)).toEqual(['density', 'done', 'reset'])
    await act(async () => void (await bound.press.current?.({ item: 'density', value: 'compact' })))
    expect(declared.at(-1)?.[0]).toMatchObject({ value: 'compact' })
    expect(remembered.at(-1)).toMatchObject({ density: 'compact' })
    await act(async () => void (await bound.press.current?.({ item: 'done', value: false })))
    expect(refsIn('done')).toEqual([])
    expect(screen.getByRole('button', { name: 'Show Done' })).toBeDefined()
    expect(await bound.press.current?.({ item: 'nothing' })).toContain('nothing called')
  })

  test('the view is restored from what this kehikko kept, a press keeps the rest of it, and another kehikko brings its own', async () => {
    const declared: HeaderItem[][] = []
    const bound = handlers()
    const { api } = fakeApi()
    const remembered: unknown[] = []
    const keeping = (kept: View | null) =>
      host({ kept, header: (items) => void declared.push(items as HeaderItem[]), remember: (view) => void remembered.push(view) })
    const { rerender } = render(<Screen host={keeping({ density: 'compact', showDone: true, column: 'review' })} api={api} now={now} handlers={bound} />)
    await waitFor(() => card('gh#1'))
    expect(declared.at(-1)?.[0]).toMatchObject({ id: 'density', value: 'compact' })
    await act(async () => void (await bound.press.current?.({ item: 'done', value: false })))
    expect(remembered.at(-1)).toEqual({ density: 'compact', showDone: false, column: 'review' })
    expect(refsIn('done')).toEqual([])

    rerender(<Screen host={keeping(null)} api={api} now={now} handlers={bound} />)
    await waitFor(() => expect(declared.at(-1)?.[0]).toMatchObject({ id: 'density', value: 'comfortable' }))
    expect(refsIn('done').length).toBeGreaterThan(0)
  })

  test('each not-ready moment is the shared cover, and no epic says what to do', () => {
    const { api } = fakeApi()
    const none = { projectPath: null, project: null, epic: null }
    for (const [where, state] of [['listening', 'waiting'], ['unhosted', 'unhosted'], ['hosted', 'no-project']] as const) {
      const { container } = render(<Screen host={host({ ...none, where })} api={api} />)
      expect(container.querySelector('[data-cover]')?.getAttribute('data-cover')).toBe(state)
      cleanup()
    }
    render(<Screen host={host({ epic: null })} api={api} />)
    expect(screen.getByText(/Open an epic/)).toBeDefined()
  })

  test('an epic that names nothing says how to put work on it', async () => {
    const { api } = fakeApi()
    render(<Screen host={host({ request: reading([]) })} api={api} now={now} />)
    await waitFor(() => screen.getByText(/names no issue, pull request or merge request yet/))
  })
})

describe('the board is told, never asks on a clock', () => {
  test('an hour open reads the moves once, sets no timer, and reads again only when the stream says so', async () => {
    const realInterval = globalThis.setInterval
    let intervals = 0
    globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => (intervals++, realInterval(...args))) as typeof setInterval
    try {
      const fake = fakeApi()
      /* Counted before `waitFor`, which keeps an interval of its own. */
      render(<Screen host={host()} api={fake.api} now={now} />)
      await act(async () => {})
      expect(intervals).toBe(0)
      await waitFor(() => expect(refsIn('todo').length).toBeGreaterThan(0))
      expect(fake.reads.count).toBe(1)
      /* An agent's move_card, published by the server. */
      const ref = refsIn('todo')[0]!
      fake.set(moveCard(noMoves(), { ref, to: 'done', tracked: 'todo', by: { kind: 'agent', name: 'a' }, at: new Date(NOW).toISOString() }, [], 0))
      await act(async () => fake.changes.forEach((change) => change()))
      await waitFor(() => expect(refsIn('done')).toContain(ref))
      expect(fake.reads.count).toBe(2)
      cleanup()
      expect(fake.changes.length).toBe(0)
    } finally {
      globalThis.setInterval = realInterval
    }
  })
})

describe('the footer', () => {
  test('a host that draws it gets the cards per column and the moves with Put all cards back; the header then has no reset', async () => {
    const footers: { id: string; kind: string; text?: string }[][] = []
    const headers: { id: string }[][] = []
    const { api } = fakeApi()
    render(
      <Screen
        host={host({ drawsFooter: true, footer: (items) => void footers.push(items as never), header: (items) => void headers.push(items as never) })}
        api={api}
        width={900}
        now={() => NOW}
      />,
    )
    await waitFor(() => expect(footers.at(-1)?.find((i) => i.id === 'columns')).toBeDefined())
    expect(footers.at(-1)?.find((i) => i.id === 'columns')?.text).toContain('To do')
    expect(footers.at(-1)?.find((i) => i.id === 'moves')).toMatchObject({ text: 'None moved' })
    expect(footers.at(-1)?.find((i) => i.id === 'reset')).toMatchObject({ kind: 'run' })
    expect(headers.at(-1)?.some((i) => i.id === 'reset')).toBe(false)
    expect(screen.queryByTestId('footnote')).toBeNull()
  })

  test('a host that does not draw it gets none, and the header keeps the reset', async () => {
    const footers: unknown[] = []
    const headers: { id: string }[][] = []
    const { api } = fakeApi()
    render(<Screen host={host({ drawsFooter: false, footer: (items) => void footers.push(items), header: (items) => void headers.push(items as never) })} api={api} width={900} now={() => NOW} />)
    await waitFor(() => expect(screen.getByTestId('footnote')).toBeDefined())
    expect(footers).toHaveLength(0)
    expect(headers.at(-1)?.some((i) => i.id === 'reset')).toBe(true)
  })
})

import { feature } from './feature.ts'

function boardWorld() {
  const opened: string[] = []
  const remembered: unknown[] = []
  const bound = handlers()
  const { api } = fakeApi()
  const picked: string[] = []
  return { opened, remembered, picked, bound, async open(width = 900) {
    render(<Screen host={host({ parts: parts(picked), remember: view => void remembered.push(view),
      openAddress: async url => (opened.push(url), { outcome: 'opened' }) as never })}
      api={api} now={now} handlers={bound} width={width} />)
    await waitFor(() => expect(card('#12')).toBeTruthy())
  } }
}

feature('page.feature', boardWorld, {
  'Given the whole epic is selected': w => w.picked.splice(0),
  'Given only Docs is picked': w => w.picked.push('docs'),
  'When I open the board': w => w.open(),
  'Then I see tracker columns, review details and the age cutoff': () => {
    expect(refsIn('todo')).toEqual(['#12', 'gh#1'])
    expect(refsIn('progress')).toEqual(['gh#2', 'gh#5'])
    expect(refsIn('review')).toEqual(['!7', 'gh#4', 'gh#3'])
    expect(refsIn('done')).toEqual(['gh#6', 'gh#8'])
    within(card('gh#4')).getByLabelText('Reviewers: Hubot (asked to review)')
    screen.getByText('1 finished more than 14 days ago is left off.')
  },
  'Then only the documentation issue and merge request appear': () => {
    expect(document.querySelectorAll('[data-card]')).toHaveLength(2)
    expect(refsIn('review')).toEqual(['!7'])
    expect(refsIn('todo')).toEqual(['#12'])
  },
  'When I move issue 1 right with Alt and the arrow': async w => {
    await w.open()
    card('gh#1').focus()
    fireEvent.keyDown(card('gh#1'), { key: 'ArrowRight', altKey: true })
  },
  'Then the board announces the local move and Put back restores To do': async () => {
    await waitFor(() => expect(refsIn('progress')).toContain('gh#1'))
    expect(screen.getByTestId('heard').textContent).toContain('This board only')
    fireEvent.click(within(card('gh#1')).getByRole('button', { name: /Put #1 back/ }))
    await waitFor(() => expect(refsIn('todo')).toContain('gh#1'))
  },
  'When I press Enter on issue 1': async w => {
    await w.open()
    fireEvent.keyDown(card('gh#1'), { key: 'Enter' })
  },
  'Then the canvas receives its GitHub address': w =>
    waitFor(() => expect(w.opened).toEqual(['https://github.com/example-org/demo/issues/1'])),
  'When I choose In review at 320 pixels': async w => {
    await w.open(320)
    fireEvent.click(screen.getByRole('tab', { name: /In review/ }))
  },
  'Then only the review column is visible': () => {
    expect(document.querySelectorAll('[data-column]')).toHaveLength(1)
    expect(refsIn('review')).toEqual(['!7', 'gh#4', 'gh#3'])
  },
  'When I choose Compact and hide Done': async w => {
    await w.open()
    await act(async () => void await w.bound.press.current?.({ item: 'density', value: 'compact' }))
    await act(async () => void await w.bound.press.current?.({ item: 'done', value: false }))
  },
  'Then compact is remembered and Show Done is offered': w => {
    expect(w.remembered.at(-1)).toMatchObject({ density: 'compact' })
    screen.getByRole('button', { name: 'Show Done' })
  },
  'When I move issue 8 up with Alt and the arrow': async w => {
    await w.open()
    fireEvent.keyDown(card('gh#8'), { key: 'ArrowUp', altKey: true })
  },
  'Then issue 8 comes before issue 6 in Done': () =>
    waitFor(() => expect(refsIn('done')).toEqual(['gh#8', 'gh#6'])),
})
