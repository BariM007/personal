import { useState, useEffect, useCallback } from "react";

// ─── Constants ────────────────────────────────────────────────────────────────
const SKILL_CATEGORIES = {
  "Electrical & Instrumentation": ["E&I Technician","Instrumentation Tech","Electrical Lead","Control Systems Tech","PLC/DCS Programmer","Analyzer Technician","Metering Tech","Cable Tray / Pulling","Fiber Optic Splicer","Power Systems Tech"],
  "Mechanical": ["Pipefitter","Millwright","Rotating Equipment Tech","Valve Tech","Compressor Tech","Pump Specialist","Boilermaker","Welder / Fabricator","HVAC Technician","Civil / Structural"],
  "Commissioning & Startup": ["Commissioning Lead","Commissioning Engineer","Pre-Commissioning Tech","Startup Specialist","Loop Check Tech","FAT Witness"],
  "Supervision & Management": ["Field Supervisor","Foreman","Site Superintendent","General Foreman","Construction Manager","QA/QC Inspector","Safety Advisor / CSO"],
  "Specialty / Other": ["Non-Destructive Testing (NDT)","Scaffolding","Insulation Tech","Equipment Operator","Heavy Equipment Operator","Crane Operator","Laborer / Helper"]
};
const CERTIFICATIONS = ["CSTS-09","H2S Alive","First Aid Level 1","First Aid Level 2","Fall Protection","Confined Space","WHMIS 2015","Operator Qualification (OQ)","Red Seal","Journey Person Certificate","PMP","P.Eng","ASTTBC","APEGA","OSSA Core"];
const SHIFT_TYPES = ["Monday–Friday Days","10/4 Rotation","14/7 Rotation","21/7 Rotation","Custom"];
const PRIORITY_COLORS = { Standard:"#4a9d6f", Urgent:"#e09c3b", Critical:"#d9534f" };
const STATUS_CONFIG = {
  Draft:              { color:"#8b949e", bg:"rgba(139,148,158,0.12)" },
  Submitted:          { color:"#58a6ff", bg:"rgba(88,166,255,0.12)"  },
  "Pending Approval": { color:"#e09c3b", bg:"rgba(224,156,59,0.12)"  },
  Approved:           { color:"#4a9d6f", bg:"rgba(74,157,111,0.12)"  },
  Rejected:           { color:"#d9534f", bg:"rgba(217,83,79,0.12)"   },
  Fulfilled:          { color:"#a371f7", bg:"rgba(163,113,247,0.12)" },
};
const WORKFLOW = ["Draft","Submitted","Pending Approval","Approved","Fulfilled"];
const MCP_SERVERS = [
  { type:"url", url:"https://drivemcp.googleapis.com/mcp/v1",  name:"gdrive-mcp"   },
  { type:"url", url:"https://gmailmcp.googleapis.com/mcp/v1",  name:"gmail-mcp"    },
];
const SHEET_HEADERS = [
  "Requisition ID","Status","Created","Submitted","Project Name","Client","Location",
  "PO Number","Cost Code","Requested By","Approver Name","Approver Email",
  "Total Headcount","Number of Roles","Role Details","Notes","Last Updated"
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
function genId() { return Math.random().toString(36).slice(2,9).toUpperCase(); }
const today = () => new Date().toISOString().slice(0,10);
const emptyRole = () => ({ id:genId(), title:"", customTitle:"", category:"", headcount:1, skillNotes:"", certifications:[], startDate:"", endDate:"", shift:"", customShift:"", priority:"Standard", leadTime:"" });
const emptyRequest = () => ({ id:`VPR-${genId()}`, status:"Draft", createdAt:today(), projectName:"", client:"", location:"", poNumber:"", costCode:"", requestedBy:"", approverName:"", approverEmail:"", submitterEmail:"", notes:"", roles:[emptyRole()], timeline:[] });
function totalHC(req) { return req.roles.reduce((s,r)=>s+(parseInt(r.headcount)||0),0); }

function reqToSheetRow(req) {
  const roleDetails = req.roles.map((r,i) => {
    const t = r.title||r.customTitle||"Unspecified";
    const shift = r.shift==="Custom"?r.customShift:r.shift;
    return `[${i+1}] ${r.headcount}× ${t} | ${r.startDate||"TBD"}→${r.endDate||"TBD"} | ${shift||"TBD"} | ${r.priority}${r.certifications.length?" | Certs: "+r.certifications.join(", "):""}${r.skillNotes?" | Notes: "+r.skillNotes:""}`;
  }).join(" ;; ");
  return [
    req.id, req.status, req.createdAt, req.submittedAt||"",
    req.projectName, req.client, req.location, req.poNumber, req.costCode,
    req.requestedBy, req.approverName, req.approverEmail,
    totalHC(req), req.roles.length, roleDetails, req.notes, today()
  ];
}

function buildEmailBody(req) {
  const rolesText = req.roles.map((r,i) => {
    const t = r.title||r.customTitle||"Unspecified";
    const shift = r.shift==="Custom"?r.customShift:r.shift;
    return `  ROLE ${i+1}: ${r.headcount}\u00d7 ${t}\n    Category  : ${r.category||"\u2014"}\n    Dates     : ${r.startDate||"TBD"} \u2192 ${r.endDate||"TBD"}\n    Shift     : ${shift||"TBD"}  |  Lead Time: ${r.leadTime||"\u2014"}\n    Priority  : ${r.priority}\n    Certs     : ${r.certifications.length?r.certifications.join(", "):"None"}\n    Notes     : ${r.skillNotes||"\u2014"}`;
  }).join("\n\n");
  return `VERSYS GROUP \u2014 PERSONNEL REQUISITION\n${"=".repeat(52)}\n\nRequisition ID : ${req.id}\nDate           : ${req.createdAt}\nRequested By   : ${req.requestedBy||"\u2014"}\nApprover       : ${req.approverName||"\u2014"}\n\nPROJECT DETAILS\n${"-".repeat(30)}\nProject        : ${req.projectName||"\u2014"}\nClient         : ${req.client||"\u2014"}\nLocation       : ${req.location||"\u2014"}\nPO / Contract  : ${req.poNumber||"\u2014"}\nCost Code      : ${req.costCode||"\u2014"}\n\nPERSONNEL REQUIRED: ${totalHC(req)} total across ${req.roles.length} role(s)\n${"-".repeat(30)}\n${rolesText}\n\nADDITIONAL NOTES\n${"-".repeat(30)}\n${req.notes||"None"}\n\n${"=".repeat(52)}\nACTION REQUIRED: Please reply APPROVED or REJECTED with any comments.\nThis requisition was submitted via the Versys Personnel Requisition System.`;
}

// ─── Sheets API via Claude MCP ────────────────────────────────────────────────
async function callClaude(systemPrompt, userMessage, mcpServers) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      system: systemPrompt,
      messages: [{ role: "user", content: userMessage }],
      mcp_servers: mcpServers,
    })
  });
  if (!res.ok) throw new Error(`API error ${res.status}`);
  const data = await res.json();
  const text = (data.content||[]).filter(b=>b.type==="text").map(b=>b.text).join("");
  const hasMcp = (data.content||[]).some(b=>b.type==="mcp_tool_result"||b.type==="mcp_tool_use");
  return { text, hasMcp, raw: data };
}

async function sheetsWrite(sheetId, action, payload) {
  // action: "append_row" | "update_row" | "ensure_headers" | "find_row"
  const sys = `You are a Google Sheets assistant. Use the Google Drive/Sheets MCP tools to perform the requested operation on spreadsheet ID: ${sheetId}. 
After completing the operation, respond ONLY with valid JSON. No markdown, no explanation.
For append/update: {"success":true} or {"success":false,"error":"..."}
For find_row: {"success":true,"rowIndex":N} where N is 1-based row number, or {"success":false,"error":"not found"}
For ensure_headers: {"success":true} or {"success":false,"error":"..."}`;

  let msg = "";
  if (action === "ensure_headers") {
    msg = `Check if row 1 of the spreadsheet has headers. If the sheet is empty or row 1 is empty, write these headers to row 1: ${JSON.stringify(SHEET_HEADERS)}. Then respond with {"success":true}.`;
  } else if (action === "append_row") {
    msg = `Append this row of data to the next empty row in the spreadsheet (after the header row):\n${JSON.stringify(payload.row)}\nThen respond with {"success":true}.`;
  } else if (action === "update_row") {
    msg = `Find the row where column A equals "${payload.id}" and update that entire row with this data:\n${JSON.stringify(payload.row)}\nIf no row found, append it instead. Then respond with {"success":true}.`;
  }

  const { text } = await callClaude(sys, msg, [MCP_SERVERS[0]]);
  try {
    return JSON.parse(text.replace(/```json|```/g,"").trim());
  } catch {
    return { success: text.toLowerCase().includes("success") };
  }
}

// ─── Settings Modal ───────────────────────────────────────────────────────────
function SettingsModal({ settings, onSave, onClose }) {
  const [sheetId, setSheetId] = useState(settings.sheetId||"");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  async function testConnection() {
    if (!sheetId.trim()) { setTestResult({ok:false,msg:"Enter a Sheet ID first."}); return; }
    setTesting(true); setTestResult(null);
    try {
      const result = await sheetsWrite(sheetId.trim(), "ensure_headers", {});
      setTestResult(result.success
        ? {ok:true, msg:"Connected! Headers written to row 1."}
        : {ok:false, msg: result.error||"Could not write to sheet. Check the ID and sharing permissions."});
    } catch(e) {
      setTestResult({ok:false, msg:"Error: "+e.message});
    }
    setTesting(false);
  }

  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.75)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
      <div style={{background:"#161b22",border:"1px solid #30363d",borderRadius:12,padding:24,width:"100%",maxWidth:540,display:"flex",flexDirection:"column",gap:16}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div style={{fontSize:15,fontWeight:700,color:"#e8eaed"}}>⚙️ Google Sheets Setup</div>
          <button onClick={onClose} style={{background:"none",border:"none",color:"#8b949e",fontSize:22,cursor:"pointer"}}>×</button>
        </div>
        <hr style={{border:"none",borderTop:"1px solid #21262d",margin:0}}/>

        {/* Instructions */}
        <div style={{background:"#0d1117",borderRadius:8,padding:14,fontSize:12,color:"#8b949e",lineHeight:1.7}}>
          <div style={{color:"#f0a500",fontWeight:700,marginBottom:6,fontSize:11,textTransform:"uppercase",letterSpacing:0.8}}>Setup Instructions</div>
          <ol style={{margin:0,paddingLeft:16,display:"flex",flexDirection:"column",gap:4}}>
            <li>Go to <strong style={{color:"#e8eaed"}}>Google Sheets</strong> and create a new spreadsheet (e.g. "Versys Personnel Requisitions")</li>
            <li>Copy the <strong style={{color:"#e8eaed"}}>Spreadsheet ID</strong> from the URL:<br/>
              <code style={{color:"#58a6ff",background:"rgba(88,166,255,0.1)",padding:"1px 5px",borderRadius:3}}>
                docs.google.com/spreadsheets/d/<strong style={{color:"#f0a500"}}>YOUR_ID_HERE</strong>/edit
              </code>
            </li>
            <li>Make sure it's accessible via your Google account (already linked to Claude)</li>
            <li>Paste the ID below and click <strong style={{color:"#e8eaed"}}>Test Connection</strong></li>
          </ol>
        </div>

        <div>
          <div style={{fontSize:11,fontWeight:600,color:"#8b949e",textTransform:"uppercase",letterSpacing:0.8,marginBottom:6}}>Spreadsheet ID</div>
          <input value={sheetId} onChange={e=>setSheetId(e.target.value)} placeholder="e.g. 1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms" style={{width:"100%",background:"#0d1117",border:"1.5px solid #30363d",borderRadius:6,padding:"9px 12px",color:"#e8eaed",fontSize:13,fontFamily:"'Space Mono',monospace"}}/>
        </div>

        {testResult && (
          <div style={{fontSize:12,padding:"10px 12px",borderRadius:6,background:testResult.ok?"rgba(74,157,111,0.12)":"rgba(217,83,79,0.12)",color:testResult.ok?"#4a9d6f":"#d9534f",border:`1px solid ${testResult.ok?"#4a9d6f":"#d9534f"}`}}>
            {testResult.ok?"✓ ":""}{testResult.msg}
          </div>
        )}

        <div style={{display:"flex",gap:10}}>
          <button onClick={testConnection} disabled={testing} style={{flex:1,padding:"10px 0",borderRadius:6,border:"1px solid #30363d",background:testing?"#1a1f27":"#21262d",color:testing?"#555":"#e8eaed",fontWeight:600,cursor:testing?"not-allowed":"pointer",fontSize:13,display:"flex",alignItems:"center",justifyContent:"center",gap:8}}>
            {testing?<><span style={{width:12,height:12,border:"2px solid #555",borderTopColor:"#e8eaed",borderRadius:"50%",display:"inline-block",animation:"spin 0.7s linear infinite"}}/>Testing…</>:"🔗 Test Connection"}
          </button>
          <button onClick={()=>onSave({sheetId:sheetId.trim()})} disabled={!sheetId.trim()} style={{flex:1,padding:"10px 0",borderRadius:6,border:"none",background:sheetId.trim()?"#f0a500":"#333",color:sheetId.trim()?"#0d1117":"#888",fontWeight:700,cursor:sheetId.trim()?"pointer":"not-allowed",fontSize:13}}>
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Approval Panel ───────────────────────────────────────────────────────────
function ApprovalPanel({ req, onApprove, onReject, onFulfill }) {
  const [comment, setComment] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const stepIdx = WORKFLOW.indexOf(req.status);
  return (
    <div style={{background:"#161b22",border:"1px solid #21262d",borderRadius:10,padding:18,display:"flex",flexDirection:"column",gap:13}}>
      <div style={{fontSize:11,fontWeight:700,color:"#f0a500",textTransform:"uppercase",letterSpacing:1}}>Approval Workflow</div>
      {/* Stepper */}
      <div style={{display:"flex",alignItems:"center"}}>
        {WORKFLOW.map((step,i)=>{
          const done=stepIdx>i&&req.status!=="Rejected";
          const active=req.status===step;
          const rej=req.status==="Rejected";
          return (
            <div key={step} style={{display:"flex",alignItems:"center",flex:i<WORKFLOW.length-1?1:"none"}}>
              <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:3}}>
                <div style={{width:25,height:25,borderRadius:"50%",display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:700,flexShrink:0,background:active?"#f0a500":done?"#4a9d6f":rej&&i===3?"rgba(217,83,79,0.2)":"#21262d",color:active?"#0d1117":done?"#fff":rej&&i===3?"#d9534f":"#555",border:`2px solid ${active?"#f0a500":done?"#4a9d6f":rej&&i===3?"#d9534f":"#30363d"}`,transition:"all 0.2s"}}>
                  {done?"✓":i+1}
                </div>
                <div style={{fontSize:8,color:active?"#f0a500":done?"#4a9d6f":"#555",fontWeight:600,textAlign:"center",maxWidth:48,lineHeight:1.2}}>{step}</div>
              </div>
              {i<WORKFLOW.length-1&&<div style={{flex:1,height:2,background:done?"#4a9d6f":"#21262d",margin:"0 2px",marginBottom:15,transition:"background 0.3s"}}/>}
            </div>
          );
        })}
      </div>
      {req.status==="Rejected"&&<div style={{fontSize:12,color:"#d9534f",fontWeight:600,textAlign:"center"}}>✗ This request was rejected</div>}
      {/* Activity log */}
      {req.timeline?.length>0&&(
        <div style={{background:"#0d1117",borderRadius:6,padding:10,maxHeight:160,overflowY:"auto"}}>
          <div style={{fontSize:10,fontWeight:600,color:"#8b949e",textTransform:"uppercase",letterSpacing:0.8,marginBottom:7}}>Activity Log</div>
          {[...req.timeline].reverse().map((t,i,arr)=>(
            <div key={i} style={{display:"flex",gap:9,marginBottom:i<arr.length-1?7:0}}>
              <div style={{width:5,height:5,borderRadius:"50%",background:"#f0a500",marginTop:5,flexShrink:0}}/>
              <div>
                <div style={{fontSize:12,color:"#e8eaed"}}>{t.action}</div>
                {t.comment&&<div style={{fontSize:11,color:"#8b949e",fontStyle:"italic",marginTop:1}}>"{t.comment}"</div>}
                <div style={{fontSize:10,color:"#6e7681",marginTop:1}}>{t.by} · {t.date}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {(req.status==="Submitted"||req.status==="Pending Approval")&&!rejecting&&(
        <div style={{display:"flex",gap:8}}>
          <button onClick={()=>onApprove("")} style={{flex:1,padding:"8px 0",borderRadius:6,border:"none",background:"rgba(74,157,111,0.15)",color:"#4a9d6f",fontWeight:700,cursor:"pointer",fontSize:13}}>✓ Approve</button>
          <button onClick={()=>setRejecting(true)} style={{flex:1,padding:"8px 0",borderRadius:6,border:"none",background:"rgba(217,83,79,0.12)",color:"#d9534f",fontWeight:700,cursor:"pointer",fontSize:13}}>✗ Reject</button>
        </div>
      )}
      {req.status==="Approved"&&(
        <button onClick={onFulfill} style={{width:"100%",padding:"8px 0",borderRadius:6,border:"none",background:"rgba(163,113,247,0.15)",color:"#a371f7",fontWeight:700,cursor:"pointer",fontSize:13}}>🎯 Mark as Fulfilled</button>
      )}
      {rejecting&&(
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          <textarea value={comment} onChange={e=>setComment(e.target.value)} placeholder="Reason for rejection (optional)…" style={{background:"#0d1117",border:"1.5px solid #d9534f",borderRadius:6,padding:"8px 10px",color:"#e8eaed",fontSize:12,resize:"vertical",minHeight:56,fontFamily:"inherit"}}/>
          <button onClick={()=>{onReject(comment);setRejecting(false);setComment("");}} style={{padding:"8px 0",borderRadius:6,border:"none",background:"#d9534f",color:"#fff",fontWeight:700,cursor:"pointer",fontSize:13}}>Confirm Rejection</button>
          <button onClick={()=>setRejecting(false)} style={{padding:"7px 0",borderRadius:6,border:"1px solid #30363d",background:"none",color:"#8b949e",fontWeight:600,cursor:"pointer",fontSize:12}}>Cancel</button>
        </div>
      )}
    </div>
  );
}

// ─── Email Modal ──────────────────────────────────────────────────────────────
function EmailModal({ req, onClose, onSent }) {
  const [to, setTo] = useState(req.approverEmail||"");
  const [cc, setCc] = useState(req.submitterEmail||"");
  const [subject, setSubject] = useState(`[APPROVAL REQUIRED] Personnel Requisition ${req.id} — ${req.projectName||"New Request"}`);
  const [body, setBody] = useState(buildEmailBody(req));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!to.trim()) { setError("Approver email is required."); return; }
    setSending(true); setError("");
    try {
      const sys = `You are an assistant that sends emails using Gmail MCP. Send the email exactly as specified. After sending, respond ONLY with valid JSON: {"success":true} or {"success":false,"error":"..."}. No markdown.`;
      const msg = `Send this email via Gmail now:\nTO: ${to}\n${cc?`CC: ${cc}\n`:""}\nSUBJECT: ${subject}\n\nBODY:\n${body}`;
      const { text, hasMcp } = await callClaude(sys, msg, [MCP_SERVERS[1]]);
      let ok = hasMcp;
      if (!ok) {
        try { ok = JSON.parse(text.replace(/```json|```/g,"").trim()).success !== false; }
        catch { ok = text.toLowerCase().includes("sent")||text.toLowerCase().includes("success"); }
      }
      if (ok) onSent(to);
      else setError("Could not confirm send. Check your Gmail connection in Claude settings.");
    } catch(e) { setError("Error: "+e.message); }
    setSending(false);
  }

  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.78)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
      <div style={{background:"#161b22",border:"1px solid #30363d",borderRadius:12,padding:24,width:"100%",maxWidth:580,maxHeight:"92vh",overflowY:"auto",display:"flex",flexDirection:"column",gap:13}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div style={{display:"flex",alignItems:"center",gap:10}}>
            <div style={{width:32,height:32,background:"rgba(88,166,255,0.15)",borderRadius:6,display:"flex",alignItems:"center",justifyContent:"center",fontSize:15}}>📧</div>
            <div>
              <div style={{fontSize:14,fontWeight:700,color:"#e8eaed"}}>Send for Approval</div>
              <div style={{fontSize:11,color:"#8b949e"}}>via Gmail · {req.id}</div>
            </div>
          </div>
          <button onClick={onClose} style={{background:"none",border:"none",color:"#8b949e",fontSize:22,cursor:"pointer"}}>×</button>
        </div>
        <hr style={{border:"none",borderTop:"1px solid #21262d",margin:0}}/>
        {[
          {l:"To — Approver Email *",v:to,s:setTo,p:"approver@versysgroup.com",t:"email"},
          {l:"CC — Your Email (optional)",v:cc,s:setCc,p:"you@versysgroup.com",t:"email"},
          {l:"Subject",v:subject,s:setSubject,p:"",t:"text"},
        ].map(({l,v,s,p,t})=>(
          <div key={l}>
            <div style={{fontSize:11,fontWeight:600,color:"#8b949e",textTransform:"uppercase",letterSpacing:0.8,marginBottom:5}}>{l}</div>
            <input type={t} value={v} onChange={e=>s(e.target.value)} placeholder={p} style={{width:"100%",background:"#0d1117",border:"1.5px solid #30363d",borderRadius:6,padding:"8px 11px",color:"#e8eaed",fontSize:13,fontFamily:"inherit"}}/>
          </div>
        ))}
        <div>
          <div style={{display:"flex",justifyContent:"space-between",marginBottom:5}}>
            <div style={{fontSize:11,fontWeight:600,color:"#8b949e",textTransform:"uppercase",letterSpacing:0.8}}>Email Body</div>
            <button onClick={()=>setBody(buildEmailBody(req))} style={{fontSize:11,color:"#8b949e",background:"none",border:"none",cursor:"pointer",textDecoration:"underline"}}>Reset</button>
          </div>
          <textarea value={body} onChange={e=>setBody(e.target.value)} style={{width:"100%",background:"#0d1117",border:"1.5px solid #30363d",borderRadius:6,padding:"9px 11px",color:"#8b949e",fontSize:11,fontFamily:"'Space Mono',monospace",resize:"vertical",minHeight:200,lineHeight:1.6}}/>
        </div>
        {error&&<div style={{fontSize:12,color:"#d9534f",background:"rgba(217,83,79,0.1)",border:"1px solid rgba(217,83,79,0.3)",borderRadius:6,padding:"9px 11px"}}>{error}</div>}
        <div style={{display:"flex",gap:10}}>
          <button onClick={onClose} style={{flex:1,padding:"10px 0",borderRadius:6,border:"1px solid #30363d",background:"none",color:"#8b949e",fontWeight:600,cursor:"pointer",fontSize:13}}>Cancel</button>
          <button onClick={send} disabled={sending} style={{flex:2,padding:"10px 0",borderRadius:6,border:"none",background:sending?"#333":"#58a6ff",color:sending?"#888":"#0d1117",fontWeight:700,cursor:sending?"not-allowed":"pointer",fontSize:13,display:"flex",alignItems:"center",justifyContent:"center",gap:8}}>
            {sending?<><span style={{width:13,height:13,border:"2px solid #666",borderTopColor:"#e8eaed",borderRadius:"50%",display:"inline-block",animation:"spin 0.7s linear infinite"}}/>Sending…</>:"📤 Send Email"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Sheets Status Banner ─────────────────────────────────────────────────────
function SheetsBanner({ syncing, lastSync, error, sheetId, onOpenSettings }) {
  return (
    <div style={{display:"flex",alignItems:"center",gap:10,padding:"7px 14px",background:error?"rgba(217,83,79,0.08)":sheetId?"rgba(74,157,111,0.08)":"rgba(240,165,0,0.08)",borderRadius:7,fontSize:12,border:`1px solid ${error?"rgba(217,83,79,0.25)":sheetId?"rgba(74,157,111,0.2)":"rgba(240,165,0,0.2)"}`}}>
      <span style={{fontSize:15}}>{syncing?"⏳":error?"⚠️":sheetId?"✅":"📋"}</span>
      <div style={{flex:1,color:error?"#d9534f":sheetId?"#4a9d6f":"#e09c3b"}}>
        {syncing?"Syncing to Google Sheets…":
         error?"Sheets sync error: "+error:
         sheetId?`Sheets connected${lastSync?" · Last sync: "+lastSync:""}`:
         "Google Sheets not configured — data is session-only"}
      </div>
      <button onClick={onOpenSettings} style={{fontSize:11,color:"#8b949e",background:"none",border:"1px solid #30363d",borderRadius:5,padding:"3px 9px",cursor:"pointer",fontWeight:600,whiteSpace:"nowrap"}}>
        {sheetId?"Settings":"Connect Sheet"}
      </button>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function App() {
  const [requests, setRequests]     = useState([]);
  const [view, setView]             = useState("list");
  const [activeReq, setActiveReq]   = useState(null);
  const [roleIdx, setRoleIdx]       = useState(0);
  const [showEmail, setShowEmail]   = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast]           = useState(null);
  const [filterStatus, setFilterStatus] = useState("All");
  const [settings, setSettings]     = useState({ sheetId:"" });
  const [syncing, setSyncing]       = useState(false);
  const [syncError, setSyncError]   = useState("");
  const [lastSync, setLastSync]     = useState("");

  // Load settings from storage
  useEffect(() => {
    async function load() {
      try {
        const r = await window.storage.get("vpr-settings");
        if (r?.value) setSettings(JSON.parse(r.value));
      } catch {}
      try {
        const r = await window.storage.get("vpr-requests");
        if (r?.value) setRequests(JSON.parse(r.value));
      } catch {}
    }
    load();
  }, []);

  // Persist requests
  useEffect(() => {
    if (requests.length === 0) return;
    window.storage.set("vpr-requests", JSON.stringify(requests)).catch(()=>{});
  }, [requests]);

  function showToast(msg, type="success") { setToast({msg,type}); setTimeout(()=>setToast(null),3800); }

  // ── Sheets sync ──
  async function syncToSheets(req) {
    if (!settings.sheetId) return;
    setSyncing(true); setSyncError("");
    try {
      await sheetsWrite(settings.sheetId, "ensure_headers", {});
      const row = reqToSheetRow(req);
      const isNew = !requests.find(r=>r.id===req.id);
      await sheetsWrite(settings.sheetId, isNew ? "append_row" : "update_row", { id:req.id, row });
      setLastSync(new Date().toLocaleTimeString());
    } catch(e) {
      setSyncError(e.message);
    }
    setSyncing(false);
  }

  function saveReq(req, skipSync=false) {
    setRequests(prev=>{
      const i=prev.findIndex(r=>r.id===req.id);
      if(i>=0){const u=[...prev];u[i]=req;return u;}
      return[...prev,req];
    });
    if (!skipSync) syncToSheets(req);
  }

  function addTimeline(req, action, comment="", by="") {
    return {...req, timeline:[...(req.timeline||[]), {action,comment,by:by||req.requestedBy||"System",date:today()}]};
  }

  function startNew() { setActiveReq(emptyRequest()); setRoleIdx(0); setView("form"); }
  function openReq(req) { setActiveReq({...req}); setRoleIdx(0); setView("review"); }
  function upd(f,v) { setActiveReq(r=>({...r,[f]:v})); }
  function updRole(i,f,v) { setActiveReq(r=>{const roles=[...r.roles];roles[i]={...roles[i],[f]:v};return{...r,roles};}); }
  function toggleCert(i,c) { setActiveReq(r=>{const roles=[...r.roles];const certs=roles[i].certifications;roles[i]={...roles[i],certifications:certs.includes(c)?certs.filter(x=>x!==c):[...certs,c]};return{...r,roles};}); }
  function addRole() { setActiveReq(r=>({...r,roles:[...r.roles,emptyRole()]})); setRoleIdx(activeReq.roles.length); }
  function removeRole(i) { setActiveReq(r=>({...r,roles:r.roles.filter((_,j)=>j!==i)})); setRoleIdx(Math.max(0,roleIdx-1)); }

  function submitRequest() {
    let req = addTimeline({...activeReq,status:"Submitted",submittedAt:today()},"Request submitted","",activeReq.requestedBy||"Submitter");
    saveReq(req);
    setActiveReq(req);
    setView("review");
    showToast(settings.sheetId?"Submitted & syncing to Google Sheets…":"Submitted! Click 'Send for Approval' to notify your approver.");
  }

  function handleStatusChange(newStatus, comment, byName, extraFields={}) {
    let req = addTimeline({...activeReq,status:newStatus,...extraFields}, `Status changed to ${newStatus}${comment?` — "${comment}"`:""}`, comment, byName||"System");
    saveReq(req);
    setActiveReq(req);
  }

  function handleApprove(comment) { handleStatusChange("Approved",comment,activeReq.approverName||"Approver"); showToast("Request approved ✓"); }
  function handleReject(comment)  { handleStatusChange("Rejected",comment,activeReq.approverName||"Approver"); showToast("Request rejected","error"); }
  function handleFulfill()        { handleStatusChange("Fulfilled","",activeReq.requestedBy||"System"); showToast("Marked as fulfilled 🎯"); }

  function handleEmailSent(toEmail) {
    let req = addTimeline({...activeReq,status:"Pending Approval",approverEmail:toEmail},`Approval email sent to ${toEmail}`,"",activeReq.requestedBy||"Submitter");
    saveReq(req);
    setActiveReq(req);
    setShowEmail(false);
    showToast(`Approval email sent to ${toEmail}`);
  }

  function saveSettings(s) {
    setSettings(s);
    window.storage.set("vpr-settings", JSON.stringify(s)).catch(()=>{});
    setShowSettings(false);
    showToast("Settings saved. Sheets will sync on next submission.");
  }

  const ro = view==="review";
  const role = activeReq?.roles[roleIdx];
  const IS = {width:"100%",background:"#0d1117",border:"1.5px solid #30363d",borderRadius:6,padding:"9px 11px",color:"#e8eaed",fontSize:13,fontFamily:"inherit",transition:"border-color 0.15s"};
  const RS = {...IS, opacity:0.72, cursor:"default"};
  const s = ro ? RS : IS;
  const statuses = ["All",...Object.keys(STATUS_CONFIG)];
  const filtered = filterStatus==="All" ? requests : requests.filter(r=>r.status===filterStatus);

  return (
    <div style={{fontFamily:"'DM Sans','Segoe UI',sans-serif",background:"#0d1117",minHeight:"100vh",color:"#e8eaed"}}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700&family=Space+Mono:wght@400;700&display=swap');
        *{box-sizing:border-box}
        ::-webkit-scrollbar{width:6px}::-webkit-scrollbar-track{background:#161b22}::-webkit-scrollbar-thumb{background:#30363d;border-radius:3px}
        input,select,textarea{font-family:inherit}
        input:not([readonly]):focus,select:not([disabled]):focus,textarea:not([readonly]):focus{outline:none;border-color:#f0a500!important;box-shadow:0 0 0 3px rgba(240,165,0,0.1)}
        .fi{animation:fi 0.25s ease}@keyframes fi{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
        @keyframes spin{to{transform:rotate(360deg)}}
        .btn{display:inline-flex;align-items:center;gap:6px;padding:9px 18px;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;border:none;transition:all 0.15s}
        .btn:hover{filter:brightness(1.12);transform:translateY(-1px)}.btn:active{transform:none}
        .badge{display:inline-flex;align-items:center;padding:2px 9px;border-radius:20px;font-size:10px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase}
        .card{background:#161b22;border:1px solid #21262d;border-radius:10px}
        .fl{font-size:11px;font-weight:600;color:#8b949e;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:5px}
        .cc{display:inline-flex;align-items:center;padding:4px 9px;border-radius:4px;font-size:11px;cursor:pointer;border:1.5px solid #30363d;margin:3px;transition:all 0.15s}
        .cc.on{background:rgba(240,165,0,0.13);border-color:#f0a500;color:#f0a500}
        .cc:not(.on){color:#8b949e}.cc:not(.on):hover{border-color:#555;color:#e8eaed}
        .rp{padding:7px 12px;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600;transition:all 0.15s;white-space:nowrap;display:inline-flex;align-items:center;gap:5px}
        select option{background:#161b22}
        .rc{transition:border-color 0.15s!important}.rc:hover{border-color:#f0a500!important}
        .ft{padding:6px 11px;border-radius:5px;font-size:12px;font-weight:600;cursor:pointer;border:1.5px solid transparent;transition:all 0.15s}
        .ft.on{background:#f0a500;color:#0d1117;border-color:#f0a500}
        .ft:not(.on){color:#8b949e;border-color:#30363d}.ft:not(.on):hover{color:#e8eaed;border-color:#555}
      `}</style>

      {/* Toast */}
      {toast&&<div style={{position:"fixed",top:18,right:18,zIndex:2000,background:toast.type==="error"?"#b03030":"#256040",color:"#fff",padding:"10px 16px",borderRadius:8,fontSize:13,fontWeight:600,boxShadow:"0 4px 24px rgba(0,0,0,0.5)",animation:"fi 0.2s ease",maxWidth:320}}>{toast.msg}</div>}

      {showSettings && <SettingsModal settings={settings} onSave={saveSettings} onClose={()=>setShowSettings(false)}/>}
      {showEmail && activeReq && <EmailModal req={activeReq} onClose={()=>setShowEmail(false)} onSent={handleEmailSent}/>}

      {/* Nav */}
      <div style={{background:"#161b22",borderBottom:"1px solid #21262d"}}>
        <div style={{maxWidth:1140,margin:"0 auto",padding:"0 24px",display:"flex",alignItems:"center",justifyContent:"space-between",height:58}}>
          <div style={{display:"flex",alignItems:"center",gap:13}}>
            <div style={{width:34,height:34,background:"#f0a500",borderRadius:7,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
              <svg width="18" height="18" fill="#0d1117" viewBox="0 0 24 24"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>
            </div>
            <div>
              <div style={{fontFamily:"'Space Mono',monospace",fontSize:13,fontWeight:700,letterSpacing:1}}>VERSYS GROUP</div>
              <div style={{fontSize:10,color:"#8b949e"}}>Personnel Requisition System</div>
            </div>
          </div>
          <div style={{display:"flex",gap:8,alignItems:"center"}}>
            <button onClick={()=>setShowSettings(true)} style={{background:"#21262d",border:"1px solid #30363d",color:"#8b949e",borderRadius:6,padding:"6px 10px",cursor:"pointer",fontSize:13}} title="Settings">⚙️</button>
            {view!=="list"&&<button className="btn" style={{background:"#21262d",color:"#e8eaed"}} onClick={()=>setView("list")}>← All Requests</button>}
            {view==="list"&&<button className="btn" style={{background:"#f0a500",color:"#0d1117"}} onClick={startNew}>+ New Request</button>}
          </div>
        </div>
      </div>

      <div style={{maxWidth:1140,margin:"0 auto",padding:"22px 24px"}}>

        {/* ── LIST ── */}
        {view==="list"&&(
          <div className="fi">
            {/* Sheets banner */}
            <div style={{marginBottom:16}}>
              <SheetsBanner syncing={syncing} lastSync={lastSync} error={syncError} sheetId={settings.sheetId} onOpenSettings={()=>setShowSettings(true)}/>
            </div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",marginBottom:14}}>
              <div>
                <div style={{fontSize:20,fontWeight:700}}>Personnel Requests</div>
                <div style={{fontSize:13,color:"#8b949e",marginTop:2}}>{requests.length} total</div>
              </div>
            </div>
            {requests.length>0&&(
              <div style={{display:"flex",gap:5,flexWrap:"wrap",marginBottom:14}}>
                {statuses.map(st=>{
                  const n=st==="All"?requests.length:requests.filter(r=>r.status===st).length;
                  if(n===0&&st!=="All")return null;
                  return <button key={st} className={`ft${filterStatus===st?" on":""}`} onClick={()=>setFilterStatus(st)}>{st} <span style={{opacity:0.65}}>({n})</span></button>;
                })}
              </div>
            )}
            {requests.length===0?(
              <div className="card" style={{padding:"56px 24px",textAlign:"center"}}>
                <div style={{fontSize:36,marginBottom:12}}>📋</div>
                <div style={{fontSize:15,fontWeight:600,color:"#8b949e"}}>No requests yet</div>
                <div style={{fontSize:13,color:"#6e7681",marginTop:6,marginBottom:20}}>Create your first personnel requisition</div>
                <button className="btn" style={{background:"#f0a500",color:"#0d1117"}} onClick={startNew}>+ New Request</button>
              </div>
            ):(
              <div style={{display:"flex",flexDirection:"column",gap:10}}>
                {filtered.map(req=>{
                  const sc=STATUS_CONFIG[req.status]||STATUS_CONFIG.Draft;
                  return(
                    <div key={req.id} className="card rc" style={{padding:"15px 20px",cursor:"pointer"}} onClick={()=>openReq(req)}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                        <div>
                          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:5,flexWrap:"wrap"}}>
                            <span style={{fontFamily:"'Space Mono',monospace",fontSize:11,color:"#f0a500"}}>{req.id}</span>
                            <span className="badge" style={{background:sc.bg,color:sc.color}}>{req.status}</span>
                            {req.timeline?.length>0&&<span style={{fontSize:10,color:"#6e7681"}}>{req.timeline.length} event{req.timeline.length!==1?"s":""}</span>}
                          </div>
                          <div style={{fontSize:15,fontWeight:600}}>{req.projectName||"Untitled Project"}</div>
                          <div style={{fontSize:12,color:"#8b949e",marginTop:2}}>{req.client}{req.location?` · ${req.location}`:""}{req.requestedBy?` · ${req.requestedBy}`:""}</div>
                        </div>
                        <div style={{textAlign:"right",flexShrink:0,marginLeft:16}}>
                          <div style={{fontSize:28,fontWeight:700,color:"#f0a500",lineHeight:1}}>{totalHC(req)}</div>
                          <div style={{fontSize:11,color:"#8b949e"}}>personnel</div>
                          <div style={{fontSize:10,color:"#6e7681",marginTop:1}}>{req.roles.length} role{req.roles.length!==1?"s":""}</div>
                        </div>
                      </div>
                      <div style={{borderTop:"1px solid #21262d",marginTop:11,paddingTop:9,display:"flex",gap:5,flexWrap:"wrap",alignItems:"center"}}>
                        {req.roles.slice(0,5).map(r=><span key={r.id} style={{fontSize:11,background:"#21262d",borderRadius:4,padding:"3px 8px",color:"#8b949e"}}>{r.headcount}× {r.title||r.customTitle||"TBD"}</span>)}
                        {req.roles.length>5&&<span style={{fontSize:11,color:"#6e7681"}}>+{req.roles.length-5} more</span>}
                        {settings.sheetId&&<span style={{marginLeft:"auto",fontSize:10,color:"#4a9d6f"}}>✅ Synced</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── FORM / REVIEW ── */}
        {(view==="form"||view==="review")&&activeReq&&(
          <div className="fi">
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:16,flexWrap:"wrap"}}>
              <span style={{fontFamily:"'Space Mono',monospace",fontSize:12,color:"#f0a500"}}>{activeReq.id}</span>
              <span className="badge" style={{background:STATUS_CONFIG[activeReq.status]?.bg,color:STATUS_CONFIG[activeReq.status]?.color}}>{activeReq.status}</span>
              <span style={{fontSize:12,color:"#6e7681"}}>Created {activeReq.createdAt}</span>
              {activeReq.submittedAt&&<span style={{fontSize:12,color:"#6e7681"}}>· Submitted {activeReq.submittedAt}</span>}
              {syncing&&<span style={{fontSize:11,color:"#e09c3b"}}>⏳ Syncing…</span>}
            </div>

            <div style={{display:"grid",gridTemplateColumns:"1fr 320px",gap:18,alignItems:"start"}}>
              {/* LEFT */}
              <div style={{display:"flex",flexDirection:"column",gap:16}}>
                {/* Project info */}
                <div className="card" style={{padding:20}}>
                  <div style={{fontSize:11,fontWeight:700,color:"#f0a500",textTransform:"uppercase",letterSpacing:1,marginBottom:15}}>Project Information</div>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
                    {[
                      {l:"Project / Job Name",f:"projectName",ph:"e.g. MBCS Compressor Station"},
                      {l:"Client",f:"client",ph:"e.g. TC Energy"},
                      {l:"Site Location",f:"location",ph:"e.g. Prince George, BC"},
                      {l:"PO / Contract #",f:"poNumber",ph:"Optional"},
                      {l:"Cost Code",f:"costCode",ph:"Optional"},
                      {l:"Requested By",f:"requestedBy",ph:"Your full name"},
                    ].map(({l,f,ph})=>(
                      <div key={f}><div className="fl">{l}</div><input style={s} placeholder={ph} value={activeReq[f]} readOnly={ro} onChange={e=>upd(f,e.target.value)}/></div>
                    ))}
                    <div><div className="fl">Approver Name</div><input style={s} placeholder="Manager name" value={activeReq.approverName} readOnly={ro} onChange={e=>upd("approverName",e.target.value)}/></div>
                    <div><div className="fl">Approver Email</div><input style={s} type="email" placeholder="approver@versysgroup.com" value={activeReq.approverEmail} readOnly={ro} onChange={e=>upd("approverEmail",e.target.value)}/></div>
                    <div style={{gridColumn:"1/-1"}}><div className="fl">Your Email (CC on approval email)</div><input style={s} type="email" placeholder="you@versysgroup.com" value={activeReq.submitterEmail} readOnly={ro} onChange={e=>upd("submitterEmail",e.target.value)}/></div>
                    <div style={{gridColumn:"1/-1"}}><div className="fl">Notes / Special Instructions</div><textarea style={{...s,resize:"vertical",minHeight:62}} placeholder="Any additional context…" value={activeReq.notes} readOnly={ro} onChange={e=>upd("notes",e.target.value)}/></div>
                  </div>
                </div>

                {/* Roles */}
                <div className="card" style={{padding:20}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:13}}>
                    <div style={{fontSize:11,fontWeight:700,color:"#f0a500",textTransform:"uppercase",letterSpacing:1}}>Roles & Skills <span style={{color:"#8b949e",fontWeight:400}}>({activeReq.roles.length})</span></div>
                    {!ro&&<button className="btn" style={{background:"#21262d",color:"#e8eaed",fontSize:12,padding:"5px 12px"}} onClick={addRole}>+ Add Role</button>}
                  </div>
                  <div style={{display:"flex",gap:5,flexWrap:"wrap",marginBottom:14}}>
                    {activeReq.roles.map((r,i)=>(
                      <div key={r.id} className="rp" style={{background:i===roleIdx?"#f0a500":"#21262d",color:i===roleIdx?"#0d1117":"#8b949e"}} onClick={()=>setRoleIdx(i)}>
                        <span style={{fontFamily:"'Space Mono',monospace",fontSize:9}}>{String(i+1).padStart(2,"0")}</span>
                        <span>{r.title||r.customTitle||"New Role"}</span>
                        {r.headcount>1&&<span style={{background:i===roleIdx?"rgba(0,0,0,0.18)":"rgba(255,255,255,0.07)",borderRadius:8,padding:"0 5px",fontSize:10}}>×{r.headcount}</span>}
                        {!ro&&activeReq.roles.length>1&&<span style={{opacity:0.4,fontSize:14,marginLeft:2}} onClick={e=>{e.stopPropagation();removeRole(i);}}>×</span>}
                      </div>
                    ))}
                  </div>

                  {role&&(
                    <div style={{display:"flex",flexDirection:"column",gap:12}}>
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 80px",gap:12}}>
                        <div>
                          <div className="fl">Category</div>
                          <select style={s} value={role.category} disabled={ro} onChange={e=>{updRole(roleIdx,"category",e.target.value);updRole(roleIdx,"title","");}}>
                            <option value="">Select…</option>
                            {Object.keys(SKILL_CATEGORIES).map(c=><option key={c} value={c}>{c}</option>)}
                            <option value="Custom">Custom / Other</option>
                          </select>
                        </div>
                        <div>
                          <div className="fl">Role / Trade</div>
                          {role.category&&role.category!=="Custom"
                            ?<select style={s} value={role.title} disabled={ro} onChange={e=>updRole(roleIdx,"title",e.target.value)}><option value="">Select…</option>{(SKILL_CATEGORIES[role.category]||[]).map(t=><option key={t} value={t}>{t}</option>)}<option value="Other">Other</option></select>
                            :<input style={s} placeholder="Specify role…" value={role.customTitle} readOnly={ro} onChange={e=>updRole(roleIdx,"customTitle",e.target.value)}/>
                          }
                        </div>
                        <div><div className="fl">Count</div><input style={s} type="number" min={1} value={role.headcount} readOnly={ro} onChange={e=>updRole(roleIdx,"headcount",e.target.value)}/></div>
                      </div>
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:12}}>
                        <div><div className="fl">Start Date</div><input style={s} type="date" value={role.startDate} readOnly={ro} onChange={e=>updRole(roleIdx,"startDate",e.target.value)}/></div>
                        <div><div className="fl">End Date</div><input style={s} type="date" value={role.endDate} readOnly={ro} onChange={e=>updRole(roleIdx,"endDate",e.target.value)}/></div>
                        <div><div className="fl">Lead Time</div><input style={s} placeholder="e.g. 2 weeks" value={role.leadTime} readOnly={ro} onChange={e=>updRole(roleIdx,"leadTime",e.target.value)}/></div>
                      </div>
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
                        <div><div className="fl">Shift / Schedule</div><select style={s} value={role.shift} disabled={ro} onChange={e=>updRole(roleIdx,"shift",e.target.value)}><option value="">Select…</option>{SHIFT_TYPES.map(t=><option key={t} value={t}>{t}</option>)}</select></div>
                        {role.shift==="Custom"
                          ?<div><div className="fl">Custom Schedule</div><input style={s} placeholder="e.g. 7 on / 7 off" value={role.customShift} readOnly={ro} onChange={e=>updRole(roleIdx,"customShift",e.target.value)}/></div>
                          :<div><div className="fl">Priority</div><select style={{...s,borderColor:PRIORITY_COLORS[role.priority]}} value={role.priority} disabled={ro} onChange={e=>updRole(roleIdx,"priority",e.target.value)}>{Object.keys(PRIORITY_COLORS).map(p=><option key={p} value={p}>{p}</option>)}</select></div>
                        }
                      </div>
                      {role.shift==="Custom"&&<div><div className="fl">Priority</div><select style={{...s,borderColor:PRIORITY_COLORS[role.priority]}} value={role.priority} disabled={ro} onChange={e=>updRole(roleIdx,"priority",e.target.value)}>{Object.keys(PRIORITY_COLORS).map(p=><option key={p} value={p}>{p}</option>)}</select></div>}
                      <div><div className="fl">Skill Notes / Requirements</div><textarea style={{...s,resize:"vertical",minHeight:64}} placeholder="Experience, software, years of experience, industry knowledge…" value={role.skillNotes} readOnly={ro} onChange={e=>updRole(roleIdx,"skillNotes",e.target.value)}/></div>
                      <div>
                        <div className="fl">Required Certifications</div>
                        <div style={{marginTop:4}}>{CERTIFICATIONS.map(c=><span key={c} className={`cc${role.certifications.includes(c)?" on":""}`} onClick={()=>!ro&&toggleCert(roleIdx,c)}>{role.certifications.includes(c)&&"✓ "}{c}</span>)}</div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT sidebar */}
              <div style={{position:"sticky",top:20,display:"flex",flexDirection:"column",gap:13}}>
                {/* Summary card */}
                <div className="card" style={{padding:17}}>
                  <div style={{fontSize:11,fontWeight:700,color:"#f0a500",textTransform:"uppercase",letterSpacing:1,marginBottom:12}}>Summary</div>
                  <div style={{display:"flex",justifyContent:"space-between",marginBottom:11,paddingBottom:11,borderBottom:"1px solid #21262d"}}>
                    <div><div style={{fontSize:30,fontWeight:700,lineHeight:1}}>{totalHC(activeReq)}</div><div style={{fontSize:11,color:"#8b949e",marginTop:2}}>Total Personnel</div></div>
                    <div style={{textAlign:"right"}}><div style={{fontSize:18,fontWeight:700}}>{activeReq.roles.length}</div><div style={{fontSize:11,color:"#8b949e",marginTop:2}}>Roles</div></div>
                  </div>
                  {activeReq.roles.map((r,i)=>(
                    <div key={r.id} style={{marginBottom:8,paddingBottom:8,borderBottom:i<activeReq.roles.length-1?"1px solid #21262d":"none"}}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                        <div style={{flex:1,paddingRight:6,minWidth:0}}>
                          <div style={{fontSize:12,fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.title||r.customTitle||<span style={{color:"#6e7681",fontStyle:"italic"}}>Unnamed</span>}</div>
                          <div style={{fontSize:10,color:"#8b949e",marginTop:1}}>{r.category||"—"}</div>
                          {(r.startDate||r.endDate)&&<div style={{fontSize:10,color:"#6e7681",marginTop:1}}>{r.startDate||"?"} → {r.endDate||"?"}</div>}
                        </div>
                        <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:3,flexShrink:0}}>
                          <span style={{fontSize:15,fontWeight:700}}>{r.headcount}</span>
                          <span className="badge" style={{background:`${PRIORITY_COLORS[r.priority]}22`,color:PRIORITY_COLORS[r.priority]}}>{r.priority}</span>
                        </div>
                      </div>
                      {r.certifications.length>0&&<div style={{marginTop:3,display:"flex",flexWrap:"wrap",gap:2}}>{r.certifications.map(c=><span key={c} style={{fontSize:9,background:"rgba(240,165,0,0.1)",color:"#f0a500",borderRadius:3,padding:"1px 5px"}}>{c}</span>)}</div>}
                    </div>
                  ))}
                </div>

                {/* Sheets status in sidebar */}
                {view==="review"&&settings.sheetId&&(
                  <div style={{fontSize:11,color:"#4a9d6f",textAlign:"center",padding:"5px 0"}}>{syncing?"⏳ Syncing to Sheets…":"✅ Synced to Google Sheets"}</div>
                )}

                {/* Action buttons */}
                {view==="form"&&(
                  <button className="btn" style={{background:"#f0a500",color:"#0d1117",width:"100%",justifyContent:"center",padding:"12px",fontSize:14,fontWeight:700}} onClick={submitRequest}>
                    <svg width="14" height="14" fill="currentColor" viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
                    Submit Requisition
                  </button>
                )}

                {view==="review"&&(
                  <>
                    {(activeReq.status==="Submitted"||activeReq.status==="Pending Approval")&&(
                      <button className="btn" style={{background:"#58a6ff",color:"#0d1117",width:"100%",justifyContent:"center",padding:"10px",fontSize:13,fontWeight:700}} onClick={()=>setShowEmail(true)}>
                        📧 {activeReq.status==="Pending Approval"?"Resend Approval Email":"Send for Approval"}
                      </button>
                    )}
                    <ApprovalPanel req={activeReq} onApprove={handleApprove} onReject={handleReject} onFulfill={handleFulfill}/>
                    <button className="btn" style={{background:"#21262d",color:"#e8eaed",width:"100%",justifyContent:"center",fontSize:13}} onClick={()=>setView("form")}>✏️ Edit Request</button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
