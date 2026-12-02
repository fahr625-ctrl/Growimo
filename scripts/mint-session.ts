import { getDb } from "../src/db/index";
const SECRET = process.env.CLERK_SECRET_KEY!;
const API = "https://api.clerk.com/v1";
const USER_ID = "user_3IYfD4pQhQ1HKjH6pb7tlLkQnAo";
async function clerk(path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}`, ...(init.headers||{}) } });
  const text = await res.text(); let j:any=null; try{j=JSON.parse(text);}catch{}
  return { status: res.status, json: j, text };
}
async function main(){
  // list existing sessions
  const sess = await clerk(`/sessions?userId=${USER_ID}`);
  console.log("SESSIONS status", sess.status);
  const active = sess.json?.data?.find((s:any)=>s.status==="active");
  console.log("ACTIVE SESSION:", active ? active.id : "none");
  const sid = active ? active.id : null;
  // create if none
  let sessionId = sid;
  if(!sessionId){
    const c = await clerk(`/sessions`,{method:"POST",body:JSON.stringify({user_id:USER_ID})});
    console.log("CREATE SESSION", c.status, c.text.slice(0,300));
    sessionId = c.json?.id;
  }
  if(sessionId){
    const tok = await clerk(`/sessions/${sessionId}/tokens`,{method:"POST"});
    console.log("TOKEN status", tok.status);
    if(tok.json?.jwt){ console.log("__session JWT="+tok.json.jwt); }
    else console.log("TOKEN BODY", tok.text.slice(0,400));
  }
  const sql=getDb();
  const u=await sql`SELECT id,email FROM users WHERE LOWER(email) LIKE '%e2e-pinterest%'`;
  console.log("DB USER:", JSON.stringify(u));
}
main().catch(e=>{console.error("ERR",e);process.exit(1);});
