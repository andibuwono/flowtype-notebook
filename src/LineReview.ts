import type {DiffLine} from './diff';

/** Render notebook and file edits with the same line rows and optional highlighting. */
export function renderLineReview(parent:HTMLElement,changes:readonly DiffLine[],oldLines?:HTMLElement[],newLines?:HTMLElement[]){
  const rows=document.createDocumentFragment();
  let before=0,after=0;
  for(const line of changes){
    const row=document.createElement('div'),sign=document.createElement('span'),text=document.createElement('span');
    row.className='ft-managed-row ft-managed-'+line.kind;
    sign.className='ft-managed-sign';text.className='ft-managed-code';
    sign.textContent=line.kind==='add'?'+':line.kind==='remove'?'−':' ';
    const highlighted=line.kind==='remove'?oldLines?.[before]:newLines?.[after];
    if(highlighted)text.append(highlighted.cloneNode(true));else text.textContent=line.text||' ';
    if(line.kind!=='add')before++;
    if(line.kind!=='remove')after++;
    row.append(sign,text);rows.append(row);
  }
  parent.replaceChildren(rows);
}
