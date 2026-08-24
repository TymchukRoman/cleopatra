import React from "react";
export function DateInput({size="md",invalid=false,className="",...rest}){
  return <input type="date" className={["clp-input",size!=="md"?"clp-input--"+size:"",invalid?"clp-input--invalid":"",className].join(" ").trim()} style={{width:"auto",minWidth:160}} {...rest}/>;
}
