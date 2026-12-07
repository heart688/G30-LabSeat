import type { FloorId } from '../types'

export const siteName = {
  zh: import.meta.env.VITE_LABSEAT_SITE_NAME_ZH || '学习空间',
  en: import.meta.env.VITE_LABSEAT_SITE_NAME_EN || 'Study spaces',
}

export const siteMedia = {
  photo: import.meta.env.VITE_LABSEAT_PHOTO_URL,
  credit: import.meta.env.VITE_LABSEAT_PHOTO_CREDIT,
  guide: {
    '4F': import.meta.env.VITE_LABSEAT_GUIDE_4F_URL,
    '5F': import.meta.env.VITE_LABSEAT_GUIDE_5F_URL,
  } satisfies Record<FloorId, string | undefined>,
}
