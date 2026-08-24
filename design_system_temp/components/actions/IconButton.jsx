import React from "react";
export function IconButton({icon,label,variant="ghost",size="md",disabled=false,className="",...rest}){
  return <button type="button" aria-label={label} title={label} disabled={disabled} className={["clp-iconbtn","clp-iconbtn--"+variant,"clp-iconbtn--"+size,className].join(" ").trim()} {...rest}>{icon}</button>;
}
