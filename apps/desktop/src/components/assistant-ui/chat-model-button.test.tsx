// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { atom } from 'nanostores'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PRIMARY_SESSION_VIEW, SessionViewProvider } from '@/app/chat/session-view'
import { createClientSessionState } from '@/lib/chat-runtime'
import { queryClient } from '@/lib/query-client'
import {
  $activeSessionId,
  $gatewayState,
  getComposerModelSelection,
  setComposerSelectionOwner,
  setCurrentModel,
  setCurrentModelSource,
  setCurrentProvider,
  setSessions
} from '@/store/session'
import {
  $sessionStates,
  clearAllSessionStates,
  publishSessionState,
  type SessionTileDelegate,
  setSessionTileDelegate
} from '@/store/session-states'
import { $shellChoice } from '@/store/shell-variant'
import type { SessionInfo } from '@/types/hermes'

import { SettingDirective } from './setting-directive'
import { TranscriptOwnerContext } from './transcript-owner-context'

const sent: { connectionId: null | string; method: string; params: Record<string, unknown>; profile: string }[] = []
const switches = () => sent.filter(call => call.method === 'config.set' && call.params.key === 'model')
const confirm = vi.hoisted(() => vi.fn())
let guarded = false

vi.mock('@/store/confirm', () => ({ confirm }))
vi.mock('@/store/gateway', async original => ({
  ...(await original<object>()),
  requestGatewayForAgent: async (
    connectionId: string,
    profile: string,
    method: string,
    params: Record<string, unknown>
  ) => {
    sent.push({ connectionId, method, params, profile })

    if (method === 'model.options') {
      return {
        model: 'big-one',
        provider: 'acme',
        providers: [{ models: ['big-one', 'small-one'], name: 'Acme', slug: 'acme' }]
      }
    }

    return guarded
      ? { confirm_message: 'costs more', confirm_required: true }
      : { model: 'small-one', provider: 'acme' }
  }
}))

const row = (connection_id: string, profile: string) =>
  ({ connection_id, id: 'shared', profile, title: 'shared' }) as unknown as SessionInfo

const reply = (key = 'model', given?: null, runtimeId: null | string = 'rt-mini', messageId = 'stream') => (
  <QueryClientProvider client={queryClient} key={messageId}>
    <SessionViewProvider
      value={{ ...PRIMARY_SESSION_VIEW, $runtimeId: atom(runtimeId), $transcriptStoredId: atom('shared') }}
    >
      <TranscriptOwnerContext value={given}>
        <SettingDirective attrs={{ key, model: 'made-up-model' }} />
      </TranscriptOwnerContext>
    </SessionViewProvider>
  </QueryClientProvider>
)

const draw = (...args: Parameters<typeof reply>) => render(reply(...args))

const button = () => screen.queryByRole('button', { name: /Choose a model for this chat/ })

async function pick(name: string) {
  fireEvent.keyDown(button()!, { key: 'Enter' })
  fireEvent.click(await screen.findByText(name))
}

describe('the chat model button', () => {
  beforeEach(() => {
    sent.length = 0
    guarded = false
    confirm.mockReset().mockResolvedValue(false)
    Element.prototype.scrollIntoView = () => {}
    queryClient.clear()
    clearAllSessionStates()
    $shellChoice.set(true)
    $gatewayState.set('open')
    // Two machines hold this chat id; the copy on screen runs on the second one, in the MAIN pane.
    setSessions([row('local', 'home'), row('mini', 'research')])
    publishSessionState('rt-mini', {
      ...createClientSessionState('shared'),
      model: 'big-one',
      owner: { connectionId: 'mini', profile: 'research' },
      provider: 'acme'
    })
    $activeSessionId.set('rt-mini')
    setSessionTileDelegate({
      updateSession: (id: string, update: (state: object) => object) => {
        const next = update($sessionStates.get()[id]) as never
        $sessionStates.set({ ...$sessionStates.get(), [id]: next })

        return next
      }
    } as unknown as SessionTileDelegate)
    setComposerSelectionOwner('local', 'home')
    setCurrentModel('my-usual')
    setCurrentProvider('acme')
    setCurrentModelSource('manual')
  })

  afterEach(() => {
    cleanup()
    $activeSessionId.set(null)
  })

  it('switches the chat that holds the text on its own machine, only on a pick, and nothing that outlives it', async () => {
    const { rerender } = draw()
    expect(button()!.textContent).toContain('Big One')
    expect(globalThis.document.body.textContent).not.toContain('made-up-model')
    expect(sent).toEqual([])

    guarded = true
    await pick('Small One')
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    // Declined: asked once, nothing resent, and the button is back on the real model.
    await waitFor(() => expect(button()!.textContent).toContain('Big One'))
    expect(switches()).toHaveLength(1)

    guarded = false
    await pick('Small One')
    await waitFor(() => expect(switches()).toHaveLength(2))
    await waitFor(() => expect(button()!.textContent).toContain('Small One'))

    for (const { connectionId, params, profile } of switches()) {
      expect({ connectionId, profile }).toEqual({ connectionId: 'mini', profile: 'research' })
      expect(params).toMatchObject({ session_id: 'rt-mini', value: 'small-one --provider acme --session' })
    }

    // The finished reply is redrawn under its saved id: a list opened just before stays open.
    fireEvent.keyDown(button()!, { key: 'Enter' })
    await screen.findByRole('menu')
    rerender(reply('model', undefined, 'rt-mini', 'saved'))
    expect(await screen.findByRole('menu')).toBeTruthy()

    // What the next new chat starts with.
    expect(getComposerModelSelection()).toEqual({ model: 'my-usual', provider: 'acme', source: 'manual' })
  })

  it('is only the link to the saved default wherever the chat is not certain', () => {
    const isLink = () => {
      expect(button()).toBeNull()
      expect(screen.getByRole('button').textContent).toContain('Open in Settings')
      cleanup()
    }

    draw()
    expect(button()).toBeTruthy()
    // The default for every new chat keeps its way in beside the button.
    expect(screen.getByRole('button', { name: 'Change the default for new chats' })).toBeTruthy()
    cleanup()

    // A group room or a Kanban card, with this very chat still open in the main pane.
    draw('model', null)
    isLink()
    // Two machines hold the id and no running session says which one this is.
    draw('model', undefined, null)
    isLink()
    // Another model setting (the backup model, a guessed helper name) is never this button.
    draw('fallback_providers')
    isLink()
    draw('delegation.helper_model')
    isLink()
    // The classic shell names the page: its Settings cannot open another machine's agent.
    $shellChoice.set(false)
    draw()
    expect(globalThis.document.body.textContent).toBe('Model')
    expect(sent).toEqual([])
  })
})
