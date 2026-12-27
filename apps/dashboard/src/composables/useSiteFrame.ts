import { type DashboardMessage, type SiteMessage, siteMessageSchema } from '@dashility/shared'
import { type Ref, onScopeDispose, ref } from 'vue'

/** Délai pour que le site réponde en mode édition (document UX, « États »). */
const READY_TIMEOUT_MS = 10_000

/**
 * Échange de messages avec le site affiché dans le cadre (architecture, « Messages » et
 * « Sécurité ») : un message n'est accepté que s'il vient de ce cadre et de l'origine du site, et
 * s'il respecte son schéma ; un message n'est envoyé qu'à cette origine, pour qu'un brouillon
 * n'arrive jamais à une autre page, même si le cadre a navigué ailleurs.
 */
export function useSiteFrame(
  frame: Ref<HTMLIFrameElement | undefined>,
  siteOrigin: () => string,
  onMessage: (message: SiteMessage) => void,
) {
  /** `loading` jusqu'au premier `ready`, `timeout` si le site ne répond pas. */
  const state = ref<'loading' | 'ready' | 'timeout'>('loading')
  let timer: ReturnType<typeof setTimeout> | undefined

  /** À chaque chargement d'une page dans le cadre : le site a 10 s pour répondre. */
  function loading() {
    clearTimeout(timer)
    if (state.value !== 'ready') state.value = 'loading'
    timer = setTimeout(() => {
      if (state.value === 'loading') state.value = 'timeout'
    }, READY_TIMEOUT_MS)
  }

  function post(message: DashboardMessage) {
    // Copie en JSON : `postMessage` refuse les proxys de Vue (types du store, brouillon), et les
    // valeurs envoyées sont de toute façon du JSON.
    const data = JSON.parse(JSON.stringify({ dashility: 1, ...message }))
    frame.value?.contentWindow?.postMessage(data, siteOrigin())
  }

  function receive(event: MessageEvent) {
    if (!frame.value || event.source !== frame.value.contentWindow) return
    if (event.origin !== siteOrigin()) return
    const parsed = siteMessageSchema.safeParse(event.data)
    if (!parsed.success) return
    if (parsed.data.type === 'ready') {
      clearTimeout(timer)
      state.value = 'ready'
    }
    onMessage(parsed.data)
  }

  addEventListener('message', receive)
  onScopeDispose(() => {
    clearTimeout(timer)
    removeEventListener('message', receive)
  })

  /** Réessayer : recharger la page du cadre. */
  function retry() {
    state.value = 'loading'
    const src = frame.value?.src
    if (frame.value && src) frame.value.src = src
  }

  return { state, post, loading, retry }
}
