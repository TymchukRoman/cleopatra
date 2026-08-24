import React from "react";
export function Button({variant="primary",size="md",loading=false,disabled=false,fullWidth=false,iconLeft,iconRight,type="button",className="",children,...rest}){
  return <button type={type} disabled={disabled||loading} className={["clp-btn","clp-btn--"+variant,"clp-btn--"+size,fullWidth?"clp-btn--full":"",className].join(" ").trim()} {...rest}>
    {loading?<span className="clp-btn__spin"/>:iconLeft||null}<span>{children}</span>{iconRight||null}
  </button>;
}
