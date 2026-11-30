import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const t = async (label, sql, params = []) => {
  try {
    await c.query(sql, params);
    console.log(label, "-> ALLOWED");
  } catch (e) {
    console.log(label, "-> REJECTED:", e.message.slice(0, 90));
  }
};
await c.query("DELETE FROM \"case\"");
await c.query("DELETE FROM customer");
await c.query("INSERT INTO customer VALUES ('CUST-00001','T','email','standard','[]')");
await c.query(`INSERT INTO "case"(case_id,customer_id,channel,raw_complaint_text,received_at,fca_deadline_at,deadline_type,updated_at)
  VALUES ('CMP-000001','CUST-00001','email','x',now(),now(),'SRC_DISP_1_4',now())`);
const ins = (prev, hash) =>
  c.query(
    `INSERT INTO audit_record(trace_id,case_id,step_id,agent_id,decision_output,confidence_score,previous_hash,immutable_hash)
     VALUES ($1,'CMP-000001','ATS1','ENG1','{}',1,$2,$3)`,
    ["TRC-" + hash.slice(0, 6), prev, hash],
  );
const zero = "0".repeat(64);
await t("insert genesis", "SELECT 1");
await ins(zero, "a".repeat(64));
console.log("genesis insert -> ok");
await t("insert with wrong previous_hash", `INSERT INTO audit_record(trace_id,case_id,step_id,agent_id,decision_output,confidence_score,previous_hash,immutable_hash) VALUES ('TRC-bad','CMP-000001','ATS2','ENG1','{}',1,'${zero}','${"b".repeat(64)}')`);
await ins("a".repeat(64), "b".repeat(64));
console.log("chained insert -> ok");
await t("UPDATE audit_record", "UPDATE audit_record SET reasoning='tamper'");
await t("DELETE audit_record", "DELETE FROM audit_record");
await t("TRUNCATE audit_record", "TRUNCATE audit_record");
await t("DELETE case with audit rows (FK)", 'DELETE FROM "case"');
const n = (await c.query("SELECT count(*)::int n FROM audit_record")).rows[0].n;
console.log("audit rows intact:", n);
await c.end();
