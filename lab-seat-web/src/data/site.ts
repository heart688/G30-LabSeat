import type { Language } from '../i18n'
import type { FloorId } from '../types'

export const siteName = {
  zh: import.meta.env.VITE_LABSEAT_SITE_NAME_ZH || '学习空间',
  en: import.meta.env.VITE_LABSEAT_SITE_NAME_EN || 'Study spaces',
}

const guide: Record<FloorId, Record<Language | 'shared', string | undefined>> = {
  '4F': {
    zh: import.meta.env.VITE_LABSEAT_GUIDE_4F_ZH_URL || import.meta.env.VITE_LABSEAT_GUIDE_4F_URL,
    en: import.meta.env.VITE_LABSEAT_GUIDE_4F_EN_URL,
    shared: import.meta.env.VITE_LABSEAT_GUIDE_4F_SHARED_URL,
  },
  '5F': {
    zh: import.meta.env.VITE_LABSEAT_GUIDE_5F_ZH_URL || import.meta.env.VITE_LABSEAT_GUIDE_5F_URL,
    en: import.meta.env.VITE_LABSEAT_GUIDE_5F_EN_URL,
    shared: import.meta.env.VITE_LABSEAT_GUIDE_5F_SHARED_URL,
  },
}

export const siteMedia = {
  photo: import.meta.env.VITE_LABSEAT_PHOTO_URL,
  credit: import.meta.env.VITE_LABSEAT_PHOTO_CREDIT,
  guide,
}
