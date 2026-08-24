import React from "react";
export function Input({size="md",invalid=false,leading,trailing,className="",...rest}){
  const cls=["clp-input",size!=="md"?"clp-input--"+size:"",invalid?"clp-input--invalid":"",className].join(" ").trim();
  if(!leading&&!trailing) return <input className={cls} {...rest}/>;
  return <div className={["clp-inputwrap",leading?"clp-inputwrap--lead":"",trailing?"clp-inputwrap--trail":""].join(" ").trim()}>
    {leading?<span className="clp-inputwrap__lead">{leading}</span>:null}
    <input className={cls} {...rest}/>
    {trailing?<span className="clp-inputwrap__trail">{trailing}</span>:null}
  </div>;
}
