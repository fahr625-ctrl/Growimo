const SECRET = process.env.CLERK_SECRET_KEY!;
const API = "https://api.clerk.com/v1";
const USER_ID = "user_3IYfD4pQhQ1HKjH6pb7tlLkQnAo";
const fs = await import("fs");
async function clerk(path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}`, ...(init.headers||{}) } });
  const text = await res.text(); let j:any=null; try{j=JSON.parse(text);}catch{}
  return { status: res.status, json: j, text };
}
async function main(){
  const sess = await clerk(`/sessions?userId=${USER_ID}`);
  let sid = sess.json?.data?.find((s:any)=>s.status==="active")?.id;
  if(!sid){ const c=await clerk(`/sessions`,{method:"POST",body:JSON.stringify({user_id:USER_ID})}); sid=c.json?.id; }
  const tok = await clerk(`/sessions/${sid}/tokens`,{method:"POST"});
  fs.writeFileSync("/home/team/shared/e2e/session-jwt.txt", tok.json?.jwt || "");
  console.log("JWT_LEN", (tok.json?.jwt||"").length, "SID", sid);
}
main().catch(e=>{console.error("ERR",e);process.exit(1);});
