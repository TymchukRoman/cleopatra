import React from "react";
const Ar=({flip})=><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={flip?{transform:"scaleX(-1)"}:null}><path d="m9 6 6 6-6 6"/></svg>;
export function Pagination({page=1,pageCount=1,onChange}){
  const go=p=>onChange&&onChange(Math.max(1,Math.min(pageCount,p)));
  let pages=[];
  if(pageCount<=7){for(let i=1;i<=pageCount;i++)pages.push(i);}
  else{
    pages=[1];
    if(page>3)pages.push("…");
    for(let i=Math.max(2,page-1);i<=Math.min(pageCount-1,page+1);i++)pages.push(i);
    if(page<pageCount-2)pages.push("…");
    pages.push(pageCount);
  }
  return <nav className="clp-pager" aria-label="Pagination">
    <button type="button" className="clp-pager__btn" disabled={page<=1} onClick={()=>go(page-1)} aria-label="Previous"><Ar flip/></button>
    {pages.map((p,i)=>p==="…"?<span key={"g"+i} className="clp-pager__gap">…</span>
      :<button key={p} type="button" className={["clp-pager__btn",p===page?"is-active":""].join(" ").trim()} onClick={()=>go(p)}>{p}</button>)}
    <button type="button" className="clp-pager__btn" disabled={page>=pageCount} onClick={()=>go(page+1)} aria-label="Next"><Ar/></button>
  </nav>;
}
