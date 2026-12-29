import { useStore } from '@nanostores/react'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useCallback, useLayoutEffect, useRef } from 'react'

import { usePaneGatedMenu } from '@/app/chat/composer/use-pane-gated-menu'
import { useSessionView } from '@/app/chat/session-view'
import type { TranscriptChat } from '@/app/chat/use-transcript-owner'
import { useModelControls } from '@/app/session/hooks/use-model-controls'
import { ModelMenuCloseContext, ModelMenuPanel } from '@/app/shell/model-menu-panel'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import { ChevronDown } from '@/lib/icons'
import { displayModelName } from '@/lib/model-status-label'
import { $gatewayState } from '@/store/session'
import { requestForSessionProfile } from '@/store/session-request-router'
import { usePortalShell } from '@/store/shell-variant'

import { settingDirectiveCopy } from './setting-directive-copy'

const noAmbientRoute = () => Promise.reject(new Error('A chat always names its own route'))

/** The chat whose open menu is being unmounted in this very commit. */
let handedOver: null | string = null

/** A finished reply is redrawn under its saved id a moment after it lands, which would shut a list the user
 *  just opened. The row that replaces it in the same commit opens it again. */
function useMenuSurvivesRedraw(runtimeId: string, open: boolean, setOpen: (open: boolean) => void) {
  const openRef = useRef(open)
  openRef.current = open

  useLayoutEffect(() => {
    if (handedOver === runtimeId) {
      handedOver = null
      setOpen(true)
    }

    return () => {
      if (openRef.current) {
        handedOver = runtimeId
        queueMicrotask(() => (handedOver = null))
      }
    }
  }, [runtimeId, setOpen])
}

/**
 * `::setting{key="model"}` inside a chat: the composer's own model menu, for the chat that holds the text. The
 * reply only places the button. What it shows is that chat's model now, the list is the picker's, and only a
 * pick the user makes there switches anything: this chat, on its own machine, never the default of new ones.
 */
export function ChatModelButton({ chat, defaultLink }: { chat: TranscriptChat; defaultLink: ReactNode }) {
  const { route, runtimeId } = chat
  const { locale } = useI18n()
  const copy = settingDirectiveCopy(locale)
  const portal = usePortalShell()
  const model = useStore(useSessionView().$model)
  const open = useStore($gatewayState) === 'open'
  const menu = usePaneGatedMenu({ keepsKeyboard: true })
  const profile = route.targetProfile || route.profile
  useMenuSurvivesRedraw(runtimeId, menu.open, menu.setOpen)

  const request = useCallback(
    <T,>(method: string, params?: Record<string, unknown>) =>
      requestForSessionProfile<T>(route, noAmbientRoute, method, params),
    [route]
  )

  const { selectModel } = useModelControls({
    cacheOwnerConnectionId: route.connectionId,
    cacheProfile: profile,
    chatOnly: true,
    queryClient: useQueryClient(),
    requestGateway: request,
    setupProfile: route.profile
  })

  return (
    <div className="my-2 flex max-w-full flex-col items-start gap-1.5" data-slot="chat-model">
      <DropdownMenu modal={!portal} onOpenChange={menu.setOpen} open={menu.open}>
        <DropdownMenuTrigger asChild>
          <Button
            className="max-w-full shrink [--portal-focus-ring-offset:var(--portal-focus-ring-inset)]!"
            data-runtime-id={runtimeId}
            disabled={!open}
            variant="outline"
          >
            {copy.chooseModel}
            {model && (
              <span className="min-w-0 truncate font-normal text-(--ui-text-tertiary)">{displayModelName(model)}</span>
            )}
            <ChevronDown className="size-3 opacity-50" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72 p-0" data-model-picker-surface="true">
          <ModelMenuCloseContext.Provider value={() => menu.setOpen(false)}>
            <ModelMenuPanel
              chatOnly
              onSelectModel={pick => (pick.sessionId === runtimeId ? selectModel(pick) : Promise.resolve(false))}
              ownerConnectionId={route.connectionId}
              profile={profile}
              requestGateway={request}
              setupProfile={route.profile}
            />
          </ModelMenuCloseContext.Provider>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="text-xs text-(--ui-text-tertiary)">
        {copy.onlyThisChat} {defaultLink}
      </div>
    </div>
  )
}
