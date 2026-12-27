import { useEffect, useState } from 'react'
import { Modal } from './ui'
import { renderChart, type Card } from './chart-card'

const link='https://solanaclassic.io/markets?pair=solc-sol'
type Preview={url:string;blob:Blob;file?:File}
export function ShareChart({card,close}:{card:Card;close:()=>void}){
  const [preview,load]=useState<Preview>()
  const [failed,fail]=useState(false)
  const [feedback,notify]=useState('')
  const [manual,reveal]=useState(false)
  useEffect(()=>{
    let alive=true, url=''
    renderChart(card).then(blob=>{
      if(!alive)return
      url=URL.createObjectURL(blob)
      let file:File|undefined
      try {
        const png=new File([blob],card.name,{type:'image/png'})
        if(typeof navigator.share==='function' && navigator.canShare?.({files:[png]})) file=png
      }catch{ /* Saving a local PNG still works. */ }
      load({url,blob,file})
    }).catch(()=>{if(alive)fail(true)})
    return ()=>{alive=false;if(url)URL.revokeObjectURL(url)}
  },[card])
  async function copyLink(){
    try{
      await navigator.clipboard.writeText(link)
      notify('Market link copied.')
      reveal(false)
    }catch{reveal(true);notify('Select the market link to copy it.')}
  }
  async function share(){
    if(!preview)return
    try{
      if(preview.file)await navigator.share({files:[preview.file]})
      else{
        await navigator.clipboard.write([new ClipboardItem({'image/png':preview.blob})])
        notify('Chart copied.')
      }
    }catch(e){
      if(!(e instanceof DOMException && e.name==='AbortError'))notify('Use Save PNG to get the image on this device.')
    }
  }
  return <Modal title="Share chart" close={close}>
    <div className="sc-export">
      {preview?<img src={preview.url} alt={card.summary} width="1600" height="900" />:
        <div className="sc-loading" role="status">{failed?'Couldn’t create this image. Close the preview and try again.':'Preparing your chart…'}</div>}
      <p>{card.period} · {card.sample?'Sample of finalized trades':'Finalized pool prices'} · {card.stamp}</p>
      <div className="sc-export-actions">
        {preview&&<a className="primary button" href={preview.url} download={card.name}>Save PNG</a>}
        {preview&&(preview.file||(typeof ClipboardItem!=='undefined'&&typeof navigator.clipboard?.write==='function'))&&
          <button type="button" onClick={share}>{preview.file?'Share image':'Copy image'}</button>}
        <button type="button" onClick={copyLink}>Copy link</button>
      </div>
      <div className="sc-notice" role="status">{feedback||'The link opens the live market. The image keeps this snapshot.'}</div>
      {manual&&<input aria-label="Market link" readOnly value={link} onFocus={e=>e.target.select()} />}
    </div>
  </Modal>
}
