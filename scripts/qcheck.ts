import { getDb } from "../src/db/index";
async function main(){
  const sql=getDb();
  const u=await sql`SELECT id,email FROM users WHERE LOWER(email) LIKE '%e2e-pinterest%'`;
  console.log("USERS:", JSON.stringify(u));
  if(u.length){
    const p=await sql`SELECT id,name,content_type,status,created_at FROM projects WHERE user_id=${u[0].id} ORDER BY created_at DESC LIMIT 5`;
    console.log("PROJECTS:", JSON.stringify(p));
  }
  const gc=await sql`SELECT id,content_type,status,created_at FROM generated_content ORDER BY created_at DESC LIMIT 5`;
  console.log("RECENT_GC:", JSON.stringify(gc));
}
main().catch(e=>{console.error(e);process.exit(1)});
