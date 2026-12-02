import { getDb } from "../src/db/index";
const sql=getDb();
const r=await sql`SELECT id,email FROM beta_signups WHERE LOWER(email)='e2e-pinterest@ctomail.io'`;
console.log("remaining beta_signups:", JSON.stringify(r));
