"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Barcode, CircleCheck, ClipboardList, FileUp, History, Mail, Package, PackagePlus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { CameraScanner } from "@/components/CameraScanner";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { parsePackageCsv, scanDecision, summarizeImport, trackingKey, type ImportResult } from "@/lib/inventory/csv";
import type { Database, Json } from "@/types/database";

type Package = Database["public"]["Tables"]["pmb_packages"]["Row"];
type Metrics = { pending: number; overdue: number; certified: number; received: number; dispatched: number };
type Tab = "Overview" | "Pending" | "History" | "Import CSV" | "Scan & Dispatch";
const tabs: Tab[] = ["Overview", "Pending", "History", "Import CSV", "Scan & Dispatch"];
const panel = "pmb-panel p-4 sm:p-5";
const inputClass = "mt-1 h-12 w-full min-w-0 rounded-lg border border-line bg-white px-3";
const button = "touch-target rounded-lg bg-brand px-4 font-bold text-white hover:brightness-95 disabled:opacity-50";
function message(error: unknown) { return error instanceof Error ? error.message : typeof error === "object" && error && "message" in error ? String(error.message) : String(error); }

export default function InventoryPage() {
  const [allowed,setAllowed] = useState<boolean|null>(null);
  const [tab,setTab] = useState<Tab>("Overview");
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [metrics,setMetrics] = useState<Metrics|null>(null);
  const [records,setRecords] = useState<Package[]>([]);
  const [query,setQuery] = useState("");
  const [filter,setFilter] = useState<"pmb"|"tracking_key">("pmb");
  const [page,setPage] = useState(0);
  const [total,setTotal] = useState(0);
  const [busy,setBusy] = useState(false);
  const gate=useRef(false);
  const [scanned,setScanned] = useState<Package[]>([]);
  const [confirm,setConfirm] = useState<Package|null>(null);
  const [scan,setScan] = useState("");
  const [recipient,setRecipient] = useState("");
  const [idNumber,setIdNumber] = useState("");
  const [camera,setCamera] = useState(false);
  const scanRef=useRef<HTMLInputElement>(null);
  const [csv,setCsv] = useState<ReturnType<typeof parsePackageCsv>|null>(null);
  const [result,setResult] = useState<ImportResult[]|null>(null);

  useEffect(()=>{
    async function check() {
      const client=createSupabaseBrowserClient();
      const {data:{user},error:authError}=await client.auth.getUser();
      if(authError || !user) throw new Error("Please sign in again.");
      const {data,error}=await client.from("pmb_members").select("active").eq("user_id",user.id).maybeSingle();
      if(error) throw error;
      setAllowed(data?.active===true);
    }
    check().catch(e=>{setAllowed(false);setError(message(e));});
  },[]);
  const loadMetrics=useCallback(async()=>{
    const {data,error}=await createSupabaseBrowserClient().rpc("pmb_metrics",{});
    if(error) throw error; setMetrics(data as unknown as Metrics);
  },[]);
  useEffect(()=>{if(allowed) loadMetrics().catch(e=>setError(message(e)));},[allowed,loadMetrics]);

  const loadRecords=useCallback(async()=>{
    if(tab!=="Pending" && tab!=="History") return;
    let req=createSupabaseBrowserClient().from("pmb_packages").select("*",{count:"exact"});
    req=tab==="Pending"?req.eq("state","pending"):req.neq("state","pending");
    if(query.trim()) req=req.eq(filter,filter==="tracking_key"?trackingKey(query):query.trim());
    const {data,error,count}=await req.order("receipt_date",{ascending:false}).order("id").range(page*50,page*50+49);
    if(error) throw error;setRecords(data??[]);setTotal(count??0);
  },[tab,query,filter,page]);
  useEffect(()=>{if(allowed) loadRecords().catch(e=>setError(message(e)));},[allowed,loadRecords]);

  function selectTab(t:Tab) {setTab(t);setError("");setNotice("");setCamera(false);setPage(0);setRecords([]);setTotal(0);}
  function focus() { window.setTimeout(()=>{ const active=document.activeElement; if (active instanceof HTMLInputElement && active!==scanRef.current) return; scanRef.current?.focus(); },30); }
  useEffect(()=>{if(tab==="Scan & Dispatch" && !confirm) focus();},[tab,confirm]);

  async function submitScan(raw:string) {
    const key=trackingKey(raw);
    if(!key || confirm || gate.current || tab!=="Scan & Dispatch" || !allowed) return;
    gate.current=true;setBusy(true);setError("");setNotice("");
    try {
      const {data,error}=await createSupabaseBrowserClient().from("pmb_packages").select("*").eq("tracking_key",key).maybeSingle();
      if(error) throw error;
      if(!data) throw new Error("Tracking number not found.");
      const decision=scanDecision(scanned,data);
      if(decision==="duplicate") throw new Error("Package already scanned in this session.");
      if(decision==="unavailable") throw new Error("Package is no longer pending.");
      if(decision==="confirm") {setConfirm(data);setCamera(false);}
      else {setScanned(old=>[...old,data]);setNotice("Package scanned successfully.");}
    } catch(e) {setError(message(e));}
    finally {setScan("");setBusy(false);gate.current=false;focus();}
  }
  function clearSession() {setScanned([]);setConfirm(null);setScan("");setRecipient("");setIdNumber("");setCamera(false);setError("");setNotice("");focus();}
  async function finish(disposition:"dispatched"|"returned") {
    if(!scanned.length || confirm || gate.current) return;
    const mixed=new Set(scanned.map(p=>p.pmb)).size>1;
    if(disposition==="dispatched" && (!recipient.trim()||!idNumber.trim())) {setError("Pickup person and ID are required.");return;}
    if(!window.confirm(`Mark exactly ${scanned.length} scanned package(s) as ${disposition}?${mixed?" This includes different PMBs.":""}`))return;
    gate.current=true;setBusy(true);setError("");setNotice("");
    try {
      const {data,error}=await createSupabaseBrowserClient().rpc("pmb_complete_dispatch",{package_ids:scanned.map(p=>p.id),recipient,recipient_id:idNumber,allow_mixed_pmb:mixed,disposition});
      if(error) throw error;clearSession();setNotice(`${data} package(s) marked as ${disposition}.`);await loadMetrics();
    }catch(e){setError(message(e));}finally{gate.current=false;setBusy(false);}
  }

  async function importCsv() {
    if(!csv || !csv.rows.length || gate.current) return;
    if(csv.rows.length>1000){setError("CSV limit: 1,000 nonempty rows per import.");return;}
    gate.current=true;setBusy(true);setError("");
    try{
      const {data,error}=await createSupabaseBrowserClient().rpc("pmb_import_packages",{input_rows:csv.rows as unknown as Json});
      if(error) throw error;
      setResult(data as unknown as ImportResult[]);await loadMetrics();
    }catch(e){setError(message(e));}finally{gate.current=false;setBusy(false);}
  }
  const summary=result && csv?summarizeImport(result,csv.empty):null;
  const last=scanned.at(-1);
  return <AppShell title="PMB Package Manager">
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">PMB Package Dashboard</h1><p className="mt-1 text-sm text-zinc-600">Package inventory and dispatch</p></div><Link href="/dashboard" className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-sm font-bold text-brand">Tracking Scanner <ArrowRight size={16}/></Link></div>
      {allowed!==true ? <section className={panel}>{allowed===null?"Checking access…":"Inventory is not enabled for this account or database. Contact your administrator."}{error&&<p className="mt-2 text-danger">{error}</p>}</section>:<>
      <nav className="flex flex-wrap gap-2 rounded-xl border border-line bg-white p-2" aria-label="Inventory sections">{tabs.map(t=><button key={t} disabled={busy} aria-pressed={t===tab} onClick={()=>selectTab(t)} className={`touch-target min-w-0 rounded-lg px-3 text-sm font-bold sm:px-5 ${t===tab?"bg-brand text-white":"text-ink hover:bg-surface"}`}>{t}</button>)}</nav>
      {error&&<div role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-danger">{error}</div>}
      {notice&&<div role="status" className="rounded border border-green-200 bg-green-50 p-3 text-success">{notice}</div>}
      {tab==="Overview"&&<>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
          {[
            {label:"Pending",value:metrics?.pending,kind:"pending",hint:"Waiting for pickup",Icon:Package},
            {label:"Over 15 days",value:metrics?.overdue,kind:"overdue",hint:"Priority follow-up",Icon:AlertTriangle},
            {label:"Dispatched today",value:metrics?.dispatched,kind:"dispatched",hint:"Released today",Icon:CircleCheck},
            {label:"Received today",value:metrics?.received,kind:"received",hint:"Received today",Icon:PackagePlus},
            {label:"Certified letters ≥15 days",value:metrics?.certified,kind:"certified",hint:"Review for return",Icon:Mail},
          ].map(({label,value,kind,hint,Icon})=><div key={kind} className={`pmb-kpi pmb-kpi--${kind}`}><div className="flex items-start justify-between gap-2"><p className="text-xs font-semibold leading-snug sm:text-sm">{label}</p><Icon className="shrink-0" size={20} aria-hidden="true"/></div><p className="mt-3 text-4xl font-extrabold leading-none tabular-nums sm:text-5xl">{value??"—"}</p><p className="mt-3 text-xs font-medium sm:text-sm">{hint}</p></div>)}
        </div>
        <section className={panel}>
          <h2 className="mb-3 text-lg font-bold">Quick actions</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {label:"Scan & Dispatch",tab:"Scan & Dispatch" as const,Icon:Barcode,primary:true},
              {label:"Pending packages",tab:"Pending" as const,Icon:ClipboardList,primary:false},
              {label:"Package history",tab:"History" as const,Icon:History,primary:false},
              {label:"Import CSV",tab:"Import CSV" as const,Icon:FileUp,primary:true},
            ].map(({label,tab:target,Icon,primary})=><button key={target} onClick={()=>selectTab(target)} className={`touch-target flex items-center gap-2 rounded-lg border px-4 text-left text-sm font-bold ${primary?"border-brand bg-brand text-white":"border-line bg-white hover:bg-surface"}`}><Icon size={19} aria-hidden="true"/>{label}</button>)}
          </div>
        </section>
      </>}
      {(tab==="Pending"||tab==="History")&&<section className={panel}>
        <div className="flex gap-2"><select aria-label="Search by" className="rounded border border-line px-2" value={filter} onChange={e=>{setFilter(e.target.value as typeof filter);setPage(0);}}><option value="pmb">PMB</option><option value="tracking_key">Tracking</option></select><input aria-label="Exact search" className={inputClass} value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}} placeholder="Exact search (empty = all)"/></div>
        <div className="mt-4">
          {!records.length?<p className="rounded-lg bg-surface p-4 text-zinc-600">No records.</p>:<>
            <div className="space-y-2 lg:hidden">{records.map(p=><PackageCard key={p.id} p={p}/>)}</div>
            <div className="hidden overflow-x-auto rounded-lg border border-line lg:block">
              <table className="w-full text-left text-sm"><thead className="border-b border-line bg-surface"><tr>
                {["Tracking number","Name","PMB","Type","Received","Status",...(tab==="History"?["Pickup / return"]:[])].map(label=><th scope="col" key={label} className="whitespace-nowrap px-3 py-3 text-xs font-bold text-zinc-600">{label}</th>)}
              </tr></thead><tbody className="divide-y divide-line">
                {records.map(p=><tr key={p.id} className="align-top hover:bg-surface"><td className="max-w-[19rem] break-all px-3 py-3 font-mono text-xs">{p.tracking_number}</td><td className="px-3 py-3 font-medium">{p.name}</td><td className="px-3 py-3 font-bold">{p.pmb}</td><td className="px-3 py-3">{p.package_type}</td><td className="whitespace-nowrap px-3 py-3">{p.receipt_date}</td><td className="px-3 py-3"><PackageStatus state={p.state}/></td>{tab==="History"&&<td className="min-w-[10rem] px-3 py-3">{p.pickup_person&&<span className="block font-medium">{p.pickup_person}</span>}{p.pickup_datetime||p.return_datetime?formatEventDate(p.pickup_datetime||p.return_datetime!):"—"}</td>}</tr>)}
              </tbody></table>
            </div>
          </>}
        </div>
        <div className="mt-3 flex items-center justify-between"><button disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>{total? page*50+1:0}–{Math.min((page+1)*50,total)} / {total}</span><button disabled={(page+1)*50>=total} onClick={()=>setPage(p=>p+1)}>Next</button></div>
      </section>}
      {tab==="Import CSV"&&<section className={panel}>
        <h2 className="font-black">Import packages</h2><p className="mt-2 text-sm text-zinc-600">tracking_number, name, pmb, package_type, receipt_date (YYYY-MM-DD). Types: C, CG, PG, PP, P, CC, S.</p>
        <input type="file" accept=".csv,text/csv" disabled={busy} className="mt-4 max-w-full" onChange={async e=>{setCsv(null);setResult(null);setError("");try{const f=e.target.files?.[0];if(f)setCsv(parsePackageCsv(await f.text()));}catch(e){setError(message(e));}}}/>
        {csv&&<div className="mt-4 space-y-2"><p>{csv.rows.length} records · {csv.empty} empty rows ignored</p><button disabled={busy||!csv.rows.length||!!result} className={button} onClick={importCsv}>Import CSV</button></div>}
        {summary&&<div className="mt-4 space-y-3"><div role="status" className={`rounded p-3 font-bold ${summary.imported===summary.total&&summary.total>0?"bg-green-50 text-success":"bg-amber-50 text-amber-900"}`}>{summary.imported===summary.total&&summary.total>0?"Successfully uploaded!":"Upload completed with warnings"}</div><p>Total {summary.total} · Imported {summary.imported} · Skipped {summary.duplicates.length+summary.invalid.length} · Empty {summary.empty}</p>
        {[["Duplicates",summary.duplicates],["Invalid or incomplete",summary.invalid]].map(([label,items])=>{const rows=items as ImportResult[];return rows.length?<details key={String(label)} open={label==="Invalid or incomplete"} className="rounded border border-line p-3"><summary className="font-bold">{String(label)} ({rows.length})</summary>{rows.map(r=><p key={r.row} className="mt-2 break-all text-sm">Row {r.row} · {r.tracking_number||"(missing)"} · PMB {r.pmb||"(missing)"} · {r.name} · {r.reason}</p>)}</details>:null;})}
        <button className="touch-target rounded border border-line px-3 font-bold" disabled={!summary.duplicates.length&&!summary.invalid.length} onClick={async()=>{try{await navigator.clipboard.writeText([...summary.duplicates,...summary.invalid].map(r=>r.tracking_number).filter(Boolean).join("\n"));setNotice("Rejected tracking numbers copied.");}catch(e){setError(message(e));}}}>Copy rejected tracking numbers</button></div>}
      </section>}
      {tab==="Scan & Dispatch"&&<div className="space-y-3">
        <div className={`rounded-2xl border p-5 text-center shadow-sm ${confirm?"border-amber-300 bg-amber-100 text-amber-950":"border-green-900 bg-[#14532d] text-white"}`}><p className="text-sm font-semibold">{confirm?"NEW PMB — CONFIRM":"LAST SCANNED PMB"}</p><p className="break-words text-6xl font-extrabold tabular-nums sm:text-7xl">{confirm?.pmb??last?.pmb??"—"}</p><p className="mt-1 text-sm">{scanned.length} scanned packages</p></div>
        {confirm&&<section role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4"><strong>Different PMB: {last?.pmb} → {confirm.pmb}</strong><p>El número de buzón escaneado es distinto al número anterior. ¿Deseas proceder?</p><div className="mt-2 flex gap-2"><button className="touch-target rounded border px-4" onClick={()=>setConfirm(null)}>Cancel</button><button className="touch-target rounded-lg bg-amber-700 px-4 font-bold text-white" onClick={()=>{setScanned(s=>[...s,confirm]);setConfirm(null);setRecipient("");setIdNumber("");}}>Yes, proceed</button></div></section>}
        <form className={panel} onSubmit={(e:FormEvent)=>{e.preventDefault();void submitScan(scan);}}>
          <label className="text-sm font-bold">Tracking number<input ref={scanRef} value={scan} onChange={e=>setScan(e.target.value)} className={inputClass+" font-mono text-lg font-semibold"} autoComplete="off" readOnly={!!confirm||busy} placeholder="Scan or type tracking number"/></label>
          <div className="mt-2 flex gap-2"><button className={button} disabled={busy||!!confirm||!scan.trim()}>Add Tracking</button><button type="button" disabled={!!confirm||busy} className="touch-target rounded border px-3" onClick={()=>setCamera(c=>!c)}>{camera?"Pause camera":"Use camera"}</button></div>
        </form>
        <CameraScanner active={camera&&!confirm} onDetected={value=>{void submitScan(value);}}/>
        <section className={panel}><h2 className="mb-3 font-bold">Pickup information</h2><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-semibold">Pickup person<input value={recipient} onChange={e=>setRecipient(e.target.value)} className={inputClass}/></label><label className="text-sm font-semibold">ID number<input value={idNumber} onChange={e=>setIdNumber(e.target.value)} className={inputClass}/></label></div></section>
        <section className={panel}><h2 className="font-bold">Scanned packages ({scanned.length})</h2>{scanned.map(p=><div key={p.id} className="mt-2"><PackageCard p={p}/><button disabled={busy||!!confirm} className="text-sm font-bold text-danger" onClick={()=>setScanned(s=>s.filter(x=>x.id!==p.id))}>Remove</button></div>)}</section>
        <div className="flex flex-wrap gap-2 rounded-xl border border-line bg-white p-3 shadow-sm"><button disabled={busy||!!confirm||!scanned.length} className={button} onClick={()=>void finish("dispatched")}>Dispatch ({scanned.length})</button><button disabled={busy||!!confirm||!scanned.length} className="touch-target rounded border px-3" onClick={()=>void finish("returned")}>Return scanned packages</button><button disabled={busy} className="touch-target rounded border px-3" onClick={clearSession}>Clear</button></div>
      </div>}
      </>}
    </div>
  </AppShell>;
}

function formatEventDate(value:string) { return new Date(value).toLocaleString("en-US",{timeZone:"America/Puerto_Rico"}); }

function PackageStatus({state}:{state:Package["state"]}) {
  const color=state==="pending"?"bg-blue-50 text-blue-800":state==="dispatched"?"bg-green-50 text-green-800":"bg-zinc-100 text-zinc-700";
  return <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-bold uppercase ${color}`}>{state}</span>;
}

function PackageCard({p}:{p:Package}) {
  return <article className="rounded-lg border border-line bg-white p-3">
    <div className="flex items-center justify-between gap-2"><strong>PMB {p.pmb}</strong><PackageStatus state={p.state}/></div>
    <p className="mt-1 font-medium">{p.name}</p><p className="break-all font-mono text-sm">{p.tracking_number}</p>
    <p className="mt-1 text-sm text-zinc-600">{p.package_type} · Received {p.receipt_date}</p>
    {p.pickup_datetime&&<p className="text-sm">Picked up {formatEventDate(p.pickup_datetime)} by {p.pickup_person}</p>}
    {p.return_datetime&&<p className="text-sm">Returned {formatEventDate(p.return_datetime)}</p>}
  </article>;
}
