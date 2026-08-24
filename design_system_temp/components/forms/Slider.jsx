import React from "react";
export function Slider({min=0,max=100,step=1,value,defaultValue,onChange,showValue=false,disabled=false,unit="",...rest}){
  const[internal,setInternal]=React.useState(defaultValue!==undefined?defaultValue:(min+max)/2);
  const v=value!==undefined?value:internal;
  const pct=((v-min)/(max-min))*100;
  return <div style={{display:"flex",alignItems:"center",gap:12,width:"100%"}}>
    <input type="range" className="clp-slider" style={{"--val":pct+"%"}} min={min} max={max} step={step} value={v} disabled={disabled}
      onChange={e=>{const n=Number(e.target.value);if(value===undefined)setInternal(n);onChange&&onChange(n);}} {...rest}/>
    {showValue?<span className="clp-num" style={{fontSize:13,color:"var(--text-2)",minWidth:38,textAlign:"right"}}>{v}{unit}</span>:null}
  </div>;
}
