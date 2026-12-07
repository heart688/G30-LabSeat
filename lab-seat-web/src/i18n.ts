import { useSyncExternalStore } from 'react'

export type Language = 'zh' | 'en'
export type BilingualText = readonly [zh: string, en: string]

export const languageLocales = { zh: 'zh-CN', en: 'en' } as const
const storageKey = 'labseat_language'
const listeners = new Set<() => void>()

function readLanguage(): Language {
  try {
    return window.localStorage.getItem(storageKey) === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

let currentLanguage = readLanguage()

function updateDocumentLanguage() {
  if (typeof document === 'undefined') return
  document.documentElement.lang = languageLocales[currentLanguage]
  document.title = currentLanguage === 'zh'
    ? 'LabSeat · 自习座位预约'
    : 'LabSeat · Study seat booking'
  document.querySelector('meta[name="description"]')?.setAttribute('content', currentLanguage === 'zh'
    ? '查看楼层布局并预约自习座位。'
    : 'Explore the floor layout and reserve a study seat.')
}

function applyLanguage(language: Language) {
  if (language === currentLanguage) return
  currentLanguage = language
  updateDocumentLanguage()
  listeners.forEach((listener) => listener())
}

export function setLanguage(language: Language) {
  try {
    window.localStorage.setItem(storageKey, language)
  } catch {
    // Switching languages still works for the current page when storage is unavailable.
  }
  applyLanguage(language)
}

export function getLanguage() {
  return currentLanguage
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const translations: Record<Language, (...text: BilingualText) => string> = {
  zh: (zh) => zh,
  en: (_zh, en) => en,
}

export function useLanguage() {
  const language = useSyncExternalStore<Language>(subscribe, getLanguage, () => 'zh')
  return { language, t: translations[language], setLanguage }
}

updateDocumentLanguage()
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey || event.key === null) applyLanguage(readLanguage())
  })
}
