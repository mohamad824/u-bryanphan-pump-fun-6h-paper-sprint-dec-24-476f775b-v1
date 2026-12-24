// u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b v1
// Selective momentum paper-trading bot for the pump.fun replay (agent-fun/replay/v2).
// Original strategy: buy coins early after launch when they show strong early buy pressure, a
// rising price and enough distinct buyers/reserve depth; small fixed size per coin; cap concurrent
// positions; hard stop-loss, trailing take-profit from peak, fixed take-profit and time stop;
// never average down; skip thin/creator-heavy launches; the replay flattens open positions at the
// end. Deterministic: stdlib only via the vendored agent-fun/replay/v2 shim, no clock, no
// randomness, no network.
import { runBot, ProtocolError } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000n;

export interface Params {
  earlyWindow: number;   // slots after create in which an entry is allowed
  minAge: number;        // min slots since create before entering
  minEarlyBuys: number;
  minEarlyBuyers: number;
  minEarlyNetSol: number;
  minEarlyUp: number;    // price vs first trade price
  nearHigh: number;      // price must be at least this share of the mint's high since create
  maxEarlyPriceUp: number;
  maxBuyerShare: number;
  maxCreatorShare: number;
  minRqSol: number;
  maxRqSol: number;
  buySizeSol: number;
  maxOpen: number;
  stopLoss: number;
  trail: number;
  trailArm: number;
  tpFull: number;
  maxHold: number;
  cooldown: number;
  minBuySol: number;
  txFeeSol: number;
}

export const DEFAULT_PARAMS: Params = {
  earlyWindow: 400,
  minAge: 100,
  minEarlyBuys: 3,
  minEarlyBuyers: 3,
  minEarlyNetSol: 0.3,
  minEarlyUp: 0.02,
  nearHigh: 0.95,
  maxEarlyPriceUp: 3.0,
  maxBuyerShare: 0.70,
  maxCreatorShare: 0.60,
  minRqSol: 1.0,
  maxRqSol: 50.0,
  buySizeSol: 0.05,
  maxOpen: 4,
  stopLoss: 0.15,
  trail: 0.25,
  trailArm: 0.05,
  tpFull: 0.40,
  maxHold: 1200,
  cooldown: 200,
  minBuySol: 0.01,
  txFeeSol: 0.000105,
};

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  creator: string | null;
  firstPrice: number | null;
  maxPrice: number;
  trades: Trade[];
  dead: boolean;
}

interface Held {
  opened: number;
  invested: number;
  peakValue: number;
  exited: boolean;
  buyPrice: number;
  peakPrice: number;
}

function num(v: bigint): number {
  return Number(v);
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const tapes = new Map<string, Tape>();
  const held = new Map<string, Held>();
  const dead = new Set<string>();
  const keep = p.earlyWindow + p.maxHold + 256;

  const tapeOf = (mint: string): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, creator: null, firstPrice: null, maxPrice: 0, trades: [], dead: false };
      tapes.set(mint, t);
    }
    return t;
  };

  const priceOf = (virtualQuote: bigint, virtualToken: bigint): number => {
    const t = num(virtualToken);
    if (t <= 0) return 0;
    return num(virtualQuote) / t;
  };

  const closeValue = (tokens: bigint, vq: bigint, vt: bigint): number => {
    const t = num(vt);
    const q = num(vq);
    const n = num(tokens);
    if (t <= 0 || n <= 0) return 0;
    return (n * q) / (t + n) - p.txFeeSol;
  };

  const earlySignal = (t: Tape, now: number): boolean => {
    if (t.created === null || t.firstPrice === null) return false;
    if (now - t.created < p.minAge) return false;
    if (now - t.created > p.earlyWindow) return false;
    if (t.dead) return false;
    const creator = t.creator ?? '';
    let buys = 0;
    let buyers = new Set<string>();
    let net = 0;
    let creatorBuy = 0;
    let totalBuy = 0;
    for (const tr of t.trades) {
      net += tr.buy ? tr.sol : -tr.sol;
      if (tr.buy) {
        buys += 1;
        buyers.add(tr.user);
        totalBuy += tr.sol;
        if (creator && tr.user === creator) creatorBuy += tr.sol;
      }
    }
    if (buys < p.minEarlyBuys || buyers.size < p.minEarlyBuyers) return false;
    if (net < p.minEarlyNetSol) return false;
    const last = t.trades[t.trades.length - 1]!.price;
    const up = last / t.firstPrice - 1;
    if (up < p.minEarlyUp || up > p.maxEarlyPriceUp) return false;
    if (t.maxPrice > 0 && last < t.maxPrice * p.nearHigh) return false;
    if (totalBuy > 0 && creatorBuy / totalBuy > p.maxCreatorShare) return false;
    let topBuyer = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.buy) byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
    }
    for (const v of byUser.values()) if (v > topBuyer) topBuyer = v;
    if (totalBuy > 0 && topBuyer / totalBuy > p.maxBuyerShare) return false;
    return true;
  };

  return {
    onBatch(state, batch) {
      const now = batch.slot;
      const tx = p.txFeeSol;
      const pendingByMint = new Map<string, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }

      const traded = new Set<string>();
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          if (t.created === null) t.created = e.slot;
          t.creator = e.creator;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          if (t.created === null) t.created = now;
          if (t.firstPrice === null) {
            t.firstPrice = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          }
          const sol = num(BigInt(e.sol_amount)) / Number(LAMPORTS);
          const price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          if (price > t.maxPrice) t.maxPrice = price;
          traded.add(e.mint);
        } else if (e.event === 'CompleteEvent') {
          const t = tapeOf(e.mint);
          t.dead = true;
        }
      }

      // Prune old tape entries.
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m]));

      // ---- Exits first ----
      const orders: { side: 'buy' | 'sell'; mint: string; quote_lamports?: bigint; token_amount?: bigint; max_slippage_bps: number }[] = [];
      const cap = state.hello.caps.max_orders_per_batch;

      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined && !pendingByMint.has(mint)) {
          held.delete(mint);
          dead.add(mint);
          continue;
        }
        if (pos === undefined) continue;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const price = priceOf(vq, vt);
        if (price > h.peakPrice) h.peakPrice = price;
        const tokens = BigInt(pos.token_amount);
        const value = closeValue(tokens, vq, vt);
        const cost = num(BigInt(pos.cost_lamports)) / Number(LAMPORTS);
        if (value > h.peakValue) h.peakValue = value;
        if (h.exited) continue;
        let exit = false;
        if (value < cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value < h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && value >= cost * (1 + p.tpFull)) exit = true;
        if (!exit && now - h.opened > p.maxHold) exit = true;
        if (!exit) continue;
        h.exited = true;
        const sellPrice = price;
        let sellPending = false;
        for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        if (sellPending) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: BigInt(pos.token_amount), max_slippage_bps: 10_000 });
        (globalThis as any).__botSellLog ??= [];
        (globalThis as any).__botSellLog.push({ mint, buyPrice: h.buyPrice, sellPrice, peakPrice: h.peakPrice, pnl: (sellPrice / h.buyPrice - 1) * 100 });
      }

      // ---- Entries ----
      let free = num(state.freeCashLamports());
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let openCount = held.size;

      const candidates: string[] = [];
      for (const mint of traded) {
        if (dead.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint)) continue;
        if (held.has(mint)) continue;
        const t = tapeOf(mint);
        if (t.created === null || now - t.created > p.earlyWindow) { dead.add(mint); continue; }
        const rqSol = num(curve.real_quote_reserves) / Number(LAMPORTS);
        if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
        candidates.push(mint);
      }

      // Buy the strongest early signals that fit, one per mint per batch.
      for (const mint of candidates) {
        if (orders.length >= cap) break;
        if (slotsLeft <= 0 || openCount >= p.maxOpen) break;
        const curve = state.curves.get(mint)!;
        const t = tapeOf(mint);
        if (!earlySignal(t, now)) continue;
        if (dead.has(mint)) continue;
        const capSol = num(state.maxBuyLamports(mint)) / Number(LAMPORTS);
        let amount = Math.min(p.buySizeSol, capSol, free - tx);
        if (amount < p.minBuySol) continue;
        if (free - tx - amount < 0) continue;
        const lamports = BigInt(Math.floor(amount * Number(LAMPORTS)));
        if (lamports <= 0n) continue;
        const buyPrice = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: 1200 });
        free -= amount + tx;
        slotsLeft -= 1;
        openCount += 1;
        t.dead = true;
        held.set(mint, { opened: now, invested: amount, peakValue: 0, exited: false, buyPrice, peakPrice: buyPrice });
        (globalThis as any).__botBuyLog ??= [];
        (globalThis as any).__botBuyLog.push({ mint, buyPrice });
      }

      return orders;
    },
  };
}

const isMain = process.argv[1] === import.meta.url || process.argv[1] === import.meta.url.replace(/^file:\/\//, '');
if (isMain) {
  try {
    await runBot(createStrategy(DEFAULT_PARAMS));
  } catch (err) {
    if (err instanceof ProtocolError && /input ended before hello/.test(err.message)) {
      process.exit(0);
    }
    throw err;
  }
}
