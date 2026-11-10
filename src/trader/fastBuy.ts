import type { DerivSocket } from '../lib/derivWs';

/**
 * Fast trades for the bots: ONE request buys the contract and streams its updates back on the same request
 * (`buy` with `subscribe: 1`), and the result counts as soon as Deriv marks it won or lost at expiry, without
 * waiting for the later "sold" step. On 1–2 tick contracts this saves several round trips per trade, so the
 * next entry lands on the next tick instead of a few ticks later.
 * Docs: https://developers.deriv.com/llms/buy.md · https://developers.deriv.com/llms/proposal-open-contract.md
 */
export interface Bought { contract_id: number; buy_price: number; payout: number }
type Contract = Record<string, unknown>;

// EDIT HERE: if no contract update has arrived this long after buying, follow the contract with its own request too.
const FALLBACK_MS = 2500;

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

/** The result is known: won or lost at expiry, or sold (early or by Deriv). */
export function isFinal(c: Contract): boolean {
  return c.is_sold === 1 || c.status === 'won' || c.status === 'lost' || c.status === 'sold' || c.status === 'cancelled';
}

/** Profit of a finished contract (exact at expiry: payout − stake when won, −stake when lost). */
export function finalProfit(c: Contract): number {
  if (c.status === 'won' && c.payout != null) return n(c.payout) - n(c.buy_price);
  if (c.status === 'lost') return -n(c.buy_price);
  return n(c.profit);
}

export function buyAndFollow(
  s: DerivSocket,
  order: { price: number; parameters: Record<string, unknown> },
  onUpdate?: (c: Contract) => void,
): { bought: Promise<Bought>; settled: Promise<Contract & { profit: number }> } {
  let boughtDone = false, finished = false, gotUpdate = false, id = 0;
  let unsub: (() => void) | undefined, fallbackUnsub: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let resB!: (b: Bought) => void, rejB!: (e: Error) => void, resS!: (c: Contract & { profit: number }) => void, rejS!: (e: Error) => void;
  const bought = new Promise<Bought>((a, b) => { resB = a; rejB = b; });
  const settled = new Promise<Contract & { profit: number }>((a, b) => { resS = a; rejS = b; });
  settled.catch(() => undefined); // a failed buy is reported through `bought`

  const cleanup = () => { clearTimeout(timer); unsub?.(); fallbackUnsub?.(); };
  const fail = (e: Error) => {
    if (!boughtDone) { boughtDone = true; rejB(e); finished = true; cleanup(); rejS(e); return; }
    if (!finished) { finished = true; cleanup(); rejS(e); }
  };
  const handle = (c: Contract) => {
    if (finished) return;
    gotUpdate = true;
    onUpdate?.(c);
    if (isFinal(c)) { finished = true; cleanup(); resS({ ...c, profit: finalProfit(c) }); }
  };
  const errOf = (m: Contract) => m.error as { message?: string; code?: string } | undefined;
  // Safety net: if the buy's own stream stays quiet, follow the contract with a separate request.
  const fallback = () => {
    if (finished || gotUpdate || !id) return;
    s.subscribe({ proposal_open_contract: 1, contract_id: id }, (m) => {
      const err = errOf(m);
      if (err) return fail(new Error(err.message ?? 'Contract error'));
      const c = m.proposal_open_contract as Contract | undefined;
      if (c) handle(c);
    }).then((u) => { fallbackUnsub = u; if (finished) u(); }).catch((e: Error) => fail(e));
  };

  s.subscribe({ buy: '1', price: order.price, parameters: order.parameters }, (m) => {
    const err = errOf(m);
    if (err) return fail(new Error(err.message ?? 'Could not buy the contract'));
    const b = m.buy as Bought | undefined;
    if (b && !boughtDone) {
      boughtDone = true; id = b.contract_id; resB(b);
      timer = setTimeout(fallback, FALLBACK_MS);
    }
    const c = m.proposal_open_contract as Contract | undefined;
    if (c) handle(c);
  }).then((u) => { unsub = u; if (finished) u(); }).catch((e: Error) => fail(e));

  return { bought, settled };
}
