CREATE TABLE supplier_account_entries (
  id uuid PRIMARY KEY,
  branch_id uuid NOT NULL REFERENCES branches(id),
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  actor_id text NOT NULL REFERENCES "user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('opening','opening_credit','credit','advance','payment','apply','terms','due','proof')),
  amount numeric(18,2) NOT NULL,
  reference text,
  payment_method_name text,
  payment_method_id uuid REFERENCES payment_methods(id),
  source text CHECK (source IN ('cash','external')),
  proof_key text,
  target_id uuid,
  due_on date,
  days integer CHECK (days BETWEEN 0 AND 3650),
  CONSTRAINT supplier_account_amount CHECK (CASE WHEN kind IN ('terms','due','proof') THEN amount=0 ELSE amount>0 END),
  CONSTRAINT supplier_account_method CHECK ((kind IN ('payment','advance')) = (payment_method_id IS NOT NULL AND source IS NOT NULL AND payment_method_name IS NOT NULL)),
  CONSTRAINT supplier_account_target CHECK ((kind IN ('proof','due','apply')) = (target_id IS NOT NULL)),
  UNIQUE (id, branch_id, supplier_id)
);
--> statement-breakpoint
CREATE INDEX supplier_account_history ON supplier_account_entries(branch_id, supplier_id, created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_account_opening ON supplier_account_entries(branch_id, supplier_id) WHERE kind IN ('opening','opening_credit');
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_account_notes ON supplier_account_entries(branch_id, supplier_id, upper(trim(reference))) WHERE kind='credit';
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_account_proof ON supplier_account_entries(branch_id, supplier_id, target_id) WHERE kind='proof';
--> statement-breakpoint
CREATE TABLE supplier_account_allocations (
  entry_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  document_id uuid NOT NULL,
  target text NOT NULL CHECK (target IN ('supplier','shipping','opening')),
  amount numeric(18,2) NOT NULL CHECK (amount>0),
  payment_id uuid UNIQUE REFERENCES purchase_payments(id),
  PRIMARY KEY (entry_id,document_id),
  FOREIGN KEY (entry_id,branch_id,supplier_id) REFERENCES supplier_account_entries(id,branch_id,supplier_id)
);
--> statement-breakpoint
CREATE INDEX supplier_account_documents ON supplier_account_allocations(branch_id, document_id);
