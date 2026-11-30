-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "customer" (
    "customer_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "preferred_channel" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "kyc_flags" JSONB NOT NULL DEFAULT '[]',
    "has_card" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "customer_pkey" PRIMARY KEY ("customer_id")
);

-- CreateTable
CREATE TABLE "case" (
    "case_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "raw_complaint_text" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL,
    "fca_deadline_at" TIMESTAMP(3) NOT NULL,
    "deadline_type" TEXT NOT NULL,
    "case_state" TEXT NOT NULL DEFAULT 'intake',
    "issue_category" TEXT,
    "secondary_category" TEXT,
    "category_confidence" DOUBLE PRECISION,
    "sentiment_score" INTEGER,
    "sla_tier" TEXT,
    "routing_decision" TEXT,
    "vulnerability_flags" JSONB NOT NULL DEFAULT '[]',
    "mandatory_pause" BOOLEAN NOT NULL DEFAULT false,
    "legal_threat" BOOLEAN NOT NULL DEFAULT false,
    "injection_suspected" BOOLEAN NOT NULL DEFAULT false,
    "duplicate_of" TEXT,
    "account_ids" JSONB NOT NULL DEFAULT '[]',
    "triage_handshake" JSONB,
    "evidence_package" JSONB,
    "evidence_handshake" JSONB,
    "liability" JSONB,
    "redress" JSONB,
    "policy_handshake" JSONB,
    "policy_escalation" TEXT,
    "stp_decision" JSONB,
    "aggregate_confidence" DOUBLE PRECISION,
    "hard_stop_flags" JSONB,
    "redress_pence" INTEGER,
    "approval_tier" TEXT,
    "letter" JSONB,
    "letter_version" INTEGER NOT NULL DEFAULT 0,
    "pipeline_started_at" TIMESTAMP(3),
    "pipeline_ended_at" TIMESTAMP(3),
    "pipeline_latency_ms" INTEGER,
    "run_count" INTEGER NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMP(3),
    "hold_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "case_pkey" PRIMARY KEY ("case_id")
);

-- CreateTable
CREATE TABLE "step_run" (
    "id" SERIAL NOT NULL,
    "case_id" TEXT NOT NULL,
    "run_no" INTEGER NOT NULL,
    "step_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "confidence" DOUBLE PRECISION,
    "hard_stops" JSONB,
    "summary" TEXT NOT NULL DEFAULT '',
    "mcp_calls" JSONB NOT NULL DEFAULT '[]',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "step_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_record" (
    "trace_id" TEXT NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "case_id" TEXT NOT NULL,
    "step_id" TEXT NOT NULL,
    "agent_id" TEXT NOT NULL,
    "context_payload_ref" TEXT,
    "context_payload_hash" TEXT,
    "decision_output" JSONB NOT NULL,
    "reasoning" TEXT NOT NULL DEFAULT '',
    "confidence_score" DOUBLE PRECISION NOT NULL,
    "hitl_action" TEXT,
    "model_version" TEXT,
    "prompt_version" TEXT,
    "mcp_calls" JSONB NOT NULL DEFAULT '[]',
    "data_sources" JSONB NOT NULL DEFAULT '[]',
    "fca_rule_refs" JSONB NOT NULL DEFAULT '[]',
    "latency_ms" INTEGER,
    "retention_years" INTEGER NOT NULL DEFAULT 6,
    "previous_hash" TEXT NOT NULL,
    "immutable_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_record_pkey" PRIMARY KEY ("trace_id")
);

-- CreateTable
CREATE TABLE "mcp_call_log" (
    "id" SERIAL NOT NULL,
    "case_id" TEXT,
    "tool" TEXT NOT NULL,
    "system" TEXT,
    "status" TEXT NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_call_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hitl_ticket" (
    "ticket_id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reasons" JSONB NOT NULL,
    "required_roles" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "tier" INTEGER NOT NULL DEFAULT 0,
    "due_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "hitl_ticket_pkey" PRIMARY KEY ("ticket_id")
);

-- CreateTable
CREATE TABLE "review_action" (
    "id" SERIAL NOT NULL,
    "case_id" TEXT NOT NULL,
    "reviewer_id" TEXT NOT NULL,
    "reviewer_role" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "justification" TEXT,
    "payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispatch" (
    "dispatch_id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "document_ref" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'letter',
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispatch_pkey" PRIMARY KEY ("dispatch_id")
);

-- CreateTable
CREATE TABLE "ground_truth" (
    "case_id" TEXT NOT NULL,
    "expected" JSONB NOT NULL,
    "scenario" TEXT NOT NULL,

    CONSTRAINT "ground_truth_pkey" PRIMARY KEY ("case_id")
);

-- CreateTable
CREATE TABLE "mock_fault" (
    "id" SERIAL NOT NULL,
    "case_id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "mode" TEXT NOT NULL,

    CONSTRAINT "mock_fault_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "t24_transaction" (
    "txn_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "posting_date" TIMESTAMP(3) NOT NULL,
    "amount_pence" INTEGER NOT NULL,
    "fee_code" TEXT,
    "description" TEXT NOT NULL,
    "balance_pence" INTEGER NOT NULL,
    "meta" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "t24_transaction_pkey" PRIMARY KEY ("txn_id")
);

-- CreateTable
CREATE TABLE "cams_authorisation" (
    "auth_id" TEXT NOT NULL,
    "card_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "merchant" TEXT NOT NULL,
    "amount_pence" INTEGER NOT NULL,
    "auth_at" TIMESTAMP(3) NOT NULL,
    "auth_result" TEXT NOT NULL DEFAULT 'approved',
    "chargeback_status" TEXT NOT NULL,
    "dispute_ref" TEXT,
    "meta" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "cams_authorisation_pkey" PRIMARY KEY ("auth_id")
);

-- CreateTable
CREATE TABLE "fsc_interaction" (
    "interaction_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "summary" TEXT NOT NULL,
    "sentiment" INTEGER NOT NULL,
    "kyc_vulnerability_flags" JSONB NOT NULL DEFAULT '[]',
    "meta" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "fsc_interaction_pkey" PRIMARY KEY ("interaction_id")
);

-- CreateTable
CREATE TABLE "ivr_call" (
    "call_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "call_at" TIMESTAMP(3) NOT NULL,
    "transcript_segment" TEXT NOT NULL,
    "distress_markers" JSONB NOT NULL DEFAULT '[]',
    "source_signature" TEXT NOT NULL,

    CONSTRAINT "ivr_call_pkey" PRIMARY KEY ("call_id")
);

-- CreateTable
CREATE TABLE "disp_rule" (
    "node_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "topics" JSONB NOT NULL,
    "version" TEXT NOT NULL DEFAULT '2026.1',

    CONSTRAINT "disp_rule_pkey" PRIMARY KEY ("node_id")
);

-- CreateTable
CREATE TABLE "precedent" (
    "node_id" TEXT NOT NULL,
    "issue_category" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "redress_band" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "finding" TEXT NOT NULL,
    "corpus" TEXT NOT NULL DEFAULT 'governed',

    CONSTRAINT "precedent_pkey" PRIMARY KEY ("node_id")
);

-- CreateTable
CREATE TABLE "precedent_rule" (
    "precedent_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,

    CONSTRAINT "precedent_rule_pkey" PRIMARY KEY ("precedent_id","rule_id")
);

-- CreateIndex
CREATE INDEX "case_case_state_idx" ON "case"("case_state");

-- CreateIndex
CREATE INDEX "case_sla_tier_idx" ON "case"("sla_tier");

-- CreateIndex
CREATE INDEX "case_issue_category_idx" ON "case"("issue_category");

-- CreateIndex
CREATE INDEX "case_channel_idx" ON "case"("channel");

-- CreateIndex
CREATE INDEX "case_customer_id_idx" ON "case"("customer_id");

-- CreateIndex
CREATE INDEX "step_run_case_id_run_no_idx" ON "step_run"("case_id", "run_no");

-- CreateIndex
CREATE UNIQUE INDEX "audit_record_sequence_key" ON "audit_record"("sequence");

-- CreateIndex
CREATE INDEX "audit_record_case_id_sequence_idx" ON "audit_record"("case_id", "sequence");

-- CreateIndex
CREATE INDEX "mcp_call_log_tool_created_at_idx" ON "mcp_call_log"("tool", "created_at");

-- CreateIndex
CREATE INDEX "mcp_call_log_case_id_idx" ON "mcp_call_log"("case_id");

-- CreateIndex
CREATE INDEX "hitl_ticket_status_due_at_idx" ON "hitl_ticket"("status", "due_at");

-- CreateIndex
CREATE INDEX "hitl_ticket_case_id_idx" ON "hitl_ticket"("case_id");

-- CreateIndex
CREATE INDEX "review_action_case_id_idx" ON "review_action"("case_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispatch_idempotency_key_key" ON "dispatch"("idempotency_key");

-- CreateIndex
CREATE INDEX "dispatch_case_id_idx" ON "dispatch"("case_id");

-- CreateIndex
CREATE UNIQUE INDEX "mock_fault_case_id_target_key" ON "mock_fault"("case_id", "target");

-- CreateIndex
CREATE INDEX "t24_transaction_customer_id_posting_date_idx" ON "t24_transaction"("customer_id", "posting_date");

-- CreateIndex
CREATE INDEX "t24_transaction_account_id_idx" ON "t24_transaction"("account_id");

-- CreateIndex
CREATE INDEX "cams_authorisation_customer_id_auth_at_idx" ON "cams_authorisation"("customer_id", "auth_at");

-- CreateIndex
CREATE INDEX "fsc_interaction_customer_id_occurred_at_idx" ON "fsc_interaction"("customer_id", "occurred_at");

-- CreateIndex
CREATE INDEX "ivr_call_customer_id_call_at_idx" ON "ivr_call"("customer_id", "call_at");

-- CreateIndex
CREATE INDEX "precedent_issue_category_idx" ON "precedent"("issue_category");

-- AddForeignKey
ALTER TABLE "case" ADD CONSTRAINT "case_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_run" ADD CONSTRAINT "step_run_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case"("case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_record" ADD CONSTRAINT "audit_record_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case"("case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hitl_ticket" ADD CONSTRAINT "hitl_ticket_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case"("case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_action" ADD CONSTRAINT "review_action_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case"("case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispatch" ADD CONSTRAINT "dispatch_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case"("case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ground_truth" ADD CONSTRAINT "ground_truth_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case"("case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mock_fault" ADD CONSTRAINT "mock_fault_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case"("case_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "precedent_rule" ADD CONSTRAINT "precedent_rule_precedent_id_fkey" FOREIGN KEY ("precedent_id") REFERENCES "precedent"("node_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "precedent_rule" ADD CONSTRAINT "precedent_rule_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "disp_rule"("node_id") ON DELETE RESTRICT ON UPDATE CASCADE;

