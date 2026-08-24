function DashboardScreen({toast,openDraft}){
const {Card,Frame,Stat,Chart,Table,Badge,Button,IconButton,Menu,Tabs,Pagination,Avatar}=window.CleopatraDesignSystem_e9996c;
const I=window.ClpIcons;
const [range,setRange]=React.useState("m");
const [page,setPage]=React.useState(1);
const rows=[
{id:1,name:"Nile Shipping Accord",party:"Ptolemy & Sons",value:"$412,000",due:"12 Sep 2026",status:"Active",tone:"ok"},
{id:2,name:"Granary Lease — Memphis",party:"Housemaster Ani",value:"$88,500",due:"01 Sep 2026",status:"Pending",tone:"warn"},
{id:3,name:"Cedar Import Charter",party:"Byblos Trading Co.",value:"$1,204,900",due:"28 Aug 2026",status:"Overdue",tone:"danger"},
{id:4,name:"Scribe Guild Retainer",party:"House of Thoth",value:"$36,200",due:"30 Sep 2026",status:"Active",tone:"ok"},
{id:5,name:"Harbor Dues — Alexandria",party:"Port Authority",value:"$220,750",due:"15 Oct 2026",status:"Draft",tone:"neutral"}];
const data={w:[{label:"Mon",value:31},{label:"Tue",value:29},{label:"Wed",value:36},{label:"Thu",value:33},{label:"Fri",value:44,accent:true},{label:"Sat",value:22},{label:"Sun",value:18}],
m:[{label:"W1",value:118},{label:"W2",value:132},{label:"W3",value:126},{label:"W4",value:151,accent:true}],
q:[{label:"Mar",value:310},{label:"Apr",value:365},{label:"May",value:402},{label:"Jun",value:388},{label:"Jul",value:452,accent:true},{label:"Aug",value:431}]};
return <div data-screen-label="Dashboard" style={{display:"flex",flexDirection:"column",gap:24,maxWidth:1120,margin:"0 auto"}}>
<div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",gap:16}}>
<div><h1 style={{fontSize:28}}>Good afternoon, Naya</h1><p style={{color:"var(--text-2)",fontSize:14,marginTop:4}}>Here is the state of the realm as of 24 Aug, 14:32.</p></div>
<div style={{display:"flex",gap:10}}><Button variant="secondary" iconLeft={I.download}>Export</Button><Button iconLeft={I.plus} onClick={openDraft}>Draft contract</Button></div>
</div>
<div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:16}}>
<Card><Stat label="Revenue" value="$2.84M" delta="12.4%" trend="up" hint="vs last quarter"/></Card>
<Card><Stat label="Outstanding" value="$1.29M" delta="4.2%" trend="down" hint="collections improving"/></Card>
<Card><Stat label="Contracts" value="86" delta="2" trend="up" hint="3 pending signature"/></Card>
<Card><Stat label="Council members" value="1,204" delta="0.0%" trend="flat" hint="steady"/></Card>
</div>
<div style={{display:"grid",gridTemplateColumns:"2fr 1fr",gap:16,alignItems:"stretch"}}>
<Card title="Treasury inflow" subtitle="Thousands USD" actions={<Tabs variant="contained" value={range} onChange={setRange} items={[{id:"w",label:"Week"},{id:"m",label:"Month"},{id:"q",label:"Quarter"}]}/>}>
<Chart type="bar" height={190} data={data[range]}/>
</Card>
<Frame wash style={{display:"flex"}} padding={24}>
<div style={{display:"flex",flexDirection:"column",gap:12,height:"100%"}}>
<div style={{display:"flex",alignItems:"center",gap:8}}><span style={{color:"var(--accent-text)"}}>{I.eye}</span><span style={{fontWeight:600,fontSize:15}}>Oracle briefing</span><Badge tone="gold">Premium</Badge></div>
<p style={{fontSize:13,color:"var(--text-2)",lineHeight:1.6}}>Cedar Import Charter is 4 days overdue; historical pattern suggests settlement within a week of a formal notice.</p>
<p style={{fontSize:13,color:"var(--text-2)",lineHeight:1.6}}>July inflow ran 16% above trend — consider moving surplus to the grain reserve.</p>
<div style={{marginTop:"auto"}}><Button variant="ghost" size="sm" onClick={()=>toast("info","Oracle","Full briefing opens in the Insights tab.")}>Open oracle</Button></div>
</div>
</Frame>
</div>
<Card padded={false} title="Contracts" subtitle="5 of 86" actions={<Menu align="right" trigger={<IconButton icon={I.more} label="Table options"/>} items={[{label:"Refresh",onSelect:()=>toast("ok","Refreshed","Ledger is current as of now.")},{label:"Export CSV",icon:I.download,onSelect:()=>toast("ok","Report exported","ledger-q3.csv is ready.")},{divider:true},{label:"Archive view",danger:true}]}/>}>
<div style={{padding:"12px 0 0"}}>
<Table selectable rowKey="id" onRowClick={r=>toast("info",r.name,"Opening contract "+r.id+"…")} columns={[
{key:"name",label:"Contract",render:r=><span><span style={{fontWeight:500}}>{r.name}</span><span className="clp-table__sub">{r.party}</span></span>},
{key:"value",label:"Value",align:"num"},
{key:"due",label:"Due",render:r=><span style={{fontSize:13,color:"var(--text-2)"}}>{r.due}</span>},
{key:"status",label:"Status",align:"right",render:r=><Badge tone={r.tone} dot>{r.status}</Badge>}]} rows={rows}/>
<div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"12px 14px"}}>
<span style={{fontSize:12,color:"var(--text-3)"}}>Showing 1–5 of 86</span>
<Pagination page={page} pageCount={18} onChange={setPage}/>
</div>
</div>
</Card>
</div>;}
window.DashboardScreen=DashboardScreen;
