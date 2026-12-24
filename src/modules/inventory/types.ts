export type ReceiptLineInput = {
  orderLineId?: string;
  itemId: string;
  itemRevision?: number;
  presentationId?: string | null;
  presentationRevision?: number;
  quantity: string;
  unitPrice?: string | null;
  discount?: string;
  lotCode?: string | null;
  expiresOn?: string | null;
};
export type ReceiveInput = {
  purchaseOrderId?: string;
  expectedOrderRevision?: number;
  locationId: string;
  requestId: string;
  supplierId: string;
  receivedOn: string;
  documentNumber?: string | null;
  notes?: string | null;
  lines: ReceiptLineInput[];
  shipping?: {
    amount: string;
    supplierId: string;
    allocation: "value" | "manual";
    amounts?: string[];
  };
};
export type PaymentInput = {
  source?: "cash" | "external";
  target?: "supplier" | "shipping";
  requestId: string;
  paymentMethodId: string;
  paidOn: string;
  amount: string;
  reference?: string | null;
};
export type AdjustmentInput =
  | {
      requestId: string;
      kind: "opening";
      entryUnit?: "l" | "ml" | "kg" | "g" | "unit";
      presentationId?: string;
      presentationRevision?: number;
      locationId: string;
      itemId: string;
      quantity: string;
      unitCost?: string | null;
      receivedOn: string;
      expiresOn?: string | null;
      lotCode?: string | null;
      reason?: string;
      observations?: string;
    }
  | {
      requestId: string;
      kind: "waste";
      locationId: string;
      lotId: string;
      revision: number;
      quantity: string;
      reason: string;
    }
  | {
      requestId: string;
      kind: "count";
      locationId: string;
      lotId: string;
      revision: number;
      countedQuantity: string;
      reason: string;
    }
  | {
      requestId: string;
      kind: "block";
      locationId: string;
      lotId: string;
      revision: number;
      blocked: boolean;
      reason: string;
    };

export type ReceiptSummary = {
  outstandingAmount: string | null;
  merchandiseAmount: string | null;
  landedAmount: string | null;
  shippingAmount: string;
  shippingSupplierId: string | null;
  shippingSupplierName: string | null;
  shippingAllocation: string;
  shippingPaidAmount: string;
  shippingBalanceDue: string;
  id: string;
  supplierId: string;
  supplierName: string;
  receivedOn: string;
  documentNumber: string | null;
  totalAmount: string | null;
  paidAmount: string;
  balanceDue: string | null;
  lineCount: number;
  createdAt: string;
};
export type ReceiptLine = {
  shippingAmount: string;
  landedTotal: string | null;
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: string;
  presentationId: string | null;
  presentationName: string | null;
  conversionFactor: string;
  quantity: string;
  baseQuantity: string;
  unitPrice: string | null;
  discount: string;
  lineTotal: string | null;
  lotId: string;
  lotCode: string | null;
  expiresOn: string | null;
};
export type PurchasePayment = {
  source?: "cash" | "external" | null;
  target: string;
  id: string;
  paymentMethodName: string;
  amount: string;
  paidOn: string;
  reference: string | null;
  createdAt: string;
};
export type ReceiptDetail = ReceiptSummary & {
  appliedCredits?: {
    amount: string;
    day: string;
    reference: string | null;
    target: string;
  }[];
  advanceAppliedAmount?: string;
  advanceApplications?: {
    id: string;
    advanceId: string;
    amount: string;
    paidOn: string;
    paymentMethodName: string;
    source: "cash" | "external";
    reference: string | null;
  }[];
  notes: string | null;
  lines: ReceiptLine[];
  payments: PurchasePayment[];
};
export type StockRow = {
  itemId: string;
  name: string;
  baseUnit: string;
  archived: boolean;
  physicalQuantity: string;
  usableQuantity: string;
  expiredQuantity: string;
  blockedQuantity: string;
  undatedQuantity: string;
  stockValue: string | null;
  averageCost: string | null;
};
export type StockResult = {
  rows: StockRow[];
  total: number;
  asOf: string;
  businessDate: string;
};
export type LotRow = {
  locationId: string;
  locationName: string;
  reservedQuantity: string;
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: string;
  receiptId: string | null;
  receivedOn: string;
  expiresOn: string | null;
  lotCode: string | null;
  initialQuantity: string;
  remainingQuantity: string;
  blocked: boolean;
  expired: boolean;
  revision: number;
  createdAt: string;
};
export type MovementRow = {
  id: string;
  lotId: string;
  itemId: string;
  kind:
    | "receipt"
    | "opening"
    | "waste"
    | "count"
    | "production_in"
    | "production_out"
    | "production_review"
    | "production"
    | "sale_consume"
    | "direct_dispatch"
    | "transfer"
    | "internal_use"
    | "return";
  delta: string;
  unitCost: string | null;
  valueDelta: string | null;
  reason: string | null;
  referenceId: string;
  actorName: string;
  createdAt: string;
};
