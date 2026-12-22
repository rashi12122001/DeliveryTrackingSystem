export type Lang = 'en' | 'hi' | 'hinglish' | 'ta';
export type Slot = 'morning' | 'afternoon' | 'evening';
export type Reason =
  | 'CUSTOMER_NOT_REACHABLE' | 'ADDRESS_ISSUE' | 'FUTURE_DELIVERY_REQUESTED' | 'CUSTOMER_REFUSED' | 'COD_NOT_READY';

export interface Address { line1: string; landmark?: string | null; city: string; pincode: string }

/** An NDR exactly as the TMS returns it. */
export interface TmsNdr {
  ndr_id: string; awb: string; brand: string; reason_code: Reason; courier_remark: string;
  attempt_no: number; attempted_at: string; payment_mode: string; cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: Address; items: { sku: string; name: string; qty: number }[]; status?: string;
}

/** What we keep. The raw phone number is never stored: only a masked form and a keyed hash. */
export interface Parcel {
  ndrId: string; awb: string; brand: string; reason: Reason; remark: string; attemptNo: number;
  attemptedAt: string; codAmount: number; item: string; name: string; phoneMasked: string; phoneHash: string;
  preferredLang: string | null; address: Address;
}

export interface TmsShipment {
  awb: string; status: string; payment_mode: string; payment_link?: string | null; address: Address;
  next_attempt: { date: string; slot: Slot } | null; opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[];
}

export type WriteAction = 'address' | 'payment-mode' | 'reattempt' | 'rto' | 'opt-out';
