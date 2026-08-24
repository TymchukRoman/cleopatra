import React from "react";
export function Textarea({invalid=false,rows=4,className="",...rest}){
  return <textarea rows={rows} className={["clp-input",invalid?"clp-input--invalid":"",className].join(" ").trim()} {...rest}/>;
}
