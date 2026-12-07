import { useState } from 'react'
import { siteMedia } from '../data/site'
import { useLanguage } from '../i18n'

export function CampusPhoto() {
  const { t } = useLanguage()
  const [failed, setFailed] = useState(false)

  if (siteMedia.photo && !failed) {
    return (
      <>
        <img className="campus-photo" src={siteMedia.photo} alt={t('学习空间内部', 'Inside the study space')} fetchPriority="high" onError={() => setFailed(true)} />
        {siteMedia.credit && <span className="campus-photo-credit">{siteMedia.credit}</span>}
      </>
    )
  }

  return (
    <div className="study-illustration" aria-hidden="true">
      <div className="study-illustration__frame">
        <i /><i /><i />
        <div className="study-illustration__table"><span /><span /><span /><span /><span /><span /></div>
        <div className="study-illustration__table"><span /><span /><span /><span /><span /><span /></div>
      </div>
    </div>
  )
}
