import { resolveModel, withModel } from '../../shared/models.ts'
import type { Settings } from '../../shared/types.ts'
import { restoreSettings, storedSettings, type Conversation } from './chat.ts'

// Switching A → B or reapplying A must not replace the original chat settings.
export function applyAssistant(chat: Conversation, settings: Settings): Conversation {
  const { beforeVcs, ...rest } = chat
  const previous = chat.settings.vcs ? beforeVcs : storedSettings(chat.settings)
  return { ...rest, settings, usageValid:false,
    ...(settings.vcs && previous && { beforeVcs: previous }) }
}

export function hasOriginalSettings(chat: Conversation) {
  const previous = chat.beforeVcs
  if (!chat.settings.vcs || !previous || previous.vcs || typeof previous.system !== 'string') return false
  const model = resolveModel(previous.model)
  return !!model && !model.unavailable && model.provider === previous.provider
}

export function regularSettings(chat: Conversation) {
  if (chat.beforeVcs && hasOriginalSettings(chat)) return restoreSettings(chat.beforeVcs)
  // Older chats and projects created directly with a VCS may have no snapshot.
  const model = resolveModel(chat.settings.model)
  if (!model || model.unavailable) return
  return withModel(model)
}
