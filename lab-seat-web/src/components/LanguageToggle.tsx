import { languageLocales, useLanguage, type Language } from '../i18n'

const languages: Language[] = ['zh', 'en']
const names = { zh: '中文', en: 'English' }

export function LanguageToggle() {
  const { language, setLanguage, t } = useLanguage()
  return (
    <div className="lab-language-switch" role="group" aria-label={t('界面语言', 'Interface language')}>
      {languages.map((code) => (
        <button
          key={code}
          type="button"
          lang={languageLocales[code]}
          aria-label={names[code]}
          aria-pressed={language === code}
          onClick={() => setLanguage(code)}
        >
          {code === 'zh' ? '中文' : 'EN'}
        </button>
      ))}
    </div>
  )
}
