import { getDb } from "../src/db/index";
const sql = getDb();
const ids = ["user_3KbZIeGa0b1MWX0NvZrUCXRcgA8","user_3JSovWoIy3ZlBNQwxFQAzqPH1H6","user_3M16hiL49ptDnmi20S7k2deZg63","user_3M40CJBMkkh9SUMzhqhdtUc3L4t"];
const rows: any = await sql`
  SELECT u.clerk_id, u.email,
         (SELECT count(*)::int FROM subscriptions s WHERE s.user_id = u.id) AS subs,
         (SELECT json_agg(to_jsonb(s) - 'stripe_customer_id') FROM subscriptions s WHERE s.user_id = u.id) AS subrows
  FROM users u WHERE u.clerk_id = ANY(${ids})`;
console.log(JSON.stringify(rows, null, 2));
