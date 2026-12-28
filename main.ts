// Capitulation Ledger — causal paper-trading bot for Solana 1H bars.
//
// Idea: in a 7-name Solana universe, the only hourly edge worth paying
// ~15-25 bps of round-trip cost for is a washout: a name that has fallen
// at least 5.5% from its trailing 30-bar high. We seat up to four such
// names at 23% of equity each (ranked by drawdown depth per unit of
// realised volatility, so a calm name's 6% washout outranks a wild name's),
// then leave on recovery (back within 1.5% of the 30-bar high), on a 4%
// trailing stop from the post-entry peak, or after 36 bars — whichever
// comes first. A name that just exited sits out an 18-bar cooldown so the
// ledger cannot churn the same washout twice.
//
// Two guardrails for a quiet final window, both inert when capitulation
// seats are trading: (1) a one-shot beta seat — if no washout has traded
// by bar 30 and breadth is strong (>=6 of 7 above their 12-bar EMA), or by
// bar 48 regardless, seat the four strongest 12-bar momentum names once
// and hold them behind a 5% trailing stop; (2) trade-count insurance —
// from bar 54, if sent orders plus open positions cannot reach the
// 8-trade minimum, seat the strongest remaining names at 15% each.
//
// Everything is causal: decisions use only closes up to the current bar,
// orders fill at the next bar's open under the harness's latency, fee,
// slippage and pool-impact model. No clock, no randomness, no network,
// no fitted schedule: the same rules run on any window.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK = 30; // bars for the washout high
const MIN_HISTORY = 24; // closes required before a washout can seat
const WASHOUT = 0.055; // drawdown from the LOOKBACK high that seats a name
const SEATS = 4;
const SEAT_WEIGHT = 0.23; // of equity, under the 25% per-name cap
const RECOVER = 0.015; // exit when back within this of the LOOKBACK high
const TRAIL = 0.04; // trailing stop from post-entry peak close
const BETA_TRAIL = 0.05;
const TIME_STOP = 36; // bars
const MIN_HOLD = 6; // bars before any exit rule may fire
const COOLDOWN = 18; // bars a name sits out after exiting
const EMA_SPAN = 12;
const MAX_SLIPPAGE_BPS = 300;

interface Seat {
  entrySeq: number;
  peak: number;
  kind: 'cap' | 'beta' | 'insurance';
}

interface Features {
  close: number;
  drawdown: number; // <= 0, vs LOOKBACK high
  vol: number; // stdev of last <=24 log returns
  ema: number;
  mom12: number;
  history: number;
}

const closes = new Map<string, number[]>();
const seats = new Map<string, Seat>();
const cooldownUntil = new Map<string, number>();
let ordersSent = 0;
let everCapitulated = false;
let betaSeated = false;

function features(symbol: string): Features | null {
  const c = closes.get(symbol);
  if (!c || c.length === 0) return null;
  const close = c[c.length - 1]!;
  const window = c.slice(-LOOKBACK);
  const high = Math.max(...window);
  const rets: number[] = [];
  for (let i = Math.max(1, c.length - 24); i < c.length; i++) {
    rets.push(Math.log(c[i]! / c[i - 1]!));
  }
  let vol = 0.01;
  if (rets.length > 5) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    vol = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  }
  const k = 2 / (EMA_SPAN + 1);
  let ema = c[0]!;
  for (let i = 1; i < c.length; i++) ema += k * (c[i]! - ema);
  const mom12 = c.length >= 13 ? close / c[c.length - 13]! - 1 : 0;
  return { close, drawdown: close / high - 1, vol, ema, mom12, history: c.length };
}

function buyOrder(state: BarsState, symbol: string, weight: number): OrderInput | null {
  const equity = Number(state.equity);
  const cash = Number(state.cash);
  const room = Number(state.weightRoom(symbol));
  const notional = Math.floor(Math.min(weight * equity, cash * 0.98, room * 0.99));
  if (notional < 200_000_000) return null; // under $200 the seat is noise
  return {
    side: 'buy',
    symbol,
    notional_quote_units: BigInt(notional),
    max_slippage_bps: MAX_SLIPPAGE_BPS,
  };
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const list = closes.get(bar.symbol) ?? [];
      list.push(Number(BigInt(bar.c)));
      closes.set(bar.symbol, list);
    }
    if (state.warmingUp) return [];

    const symbols = [...state.symbols.keys()].sort();
    const feat = new Map<string, Features>();
    for (const s of symbols) {
      const f = features(s);
      if (f) feat.set(s, f);
    }

    // Drop seat records whose buy never filled (rejected at the open).
    for (const [symbol, seat] of seats) {
      if (!state.positions.has(symbol) && state.seq > seat.entrySeq + 1) {
        seats.delete(symbol);
      }
    }

    const orders: OrderInput[] = [];
    const selling = new Set<string>();

    // Exits first: recovery, trailing stop, or time stop.
    for (const symbol of symbols) {
      const seat = seats.get(symbol);
      const pos = state.positions.get(symbol);
      const f = feat.get(symbol);
      if (!seat || !pos || !f) continue;
      seat.peak = Math.max(seat.peak, f.close);
      const held = state.seq - seat.entrySeq;
      if (held < MIN_HOLD) continue;
      const trail = seat.kind === 'cap' ? TRAIL : BETA_TRAIL;
      const recovered = seat.kind === 'cap' && f.drawdown > -RECOVER;
      const stopped = f.close / seat.peak - 1 < -trail;
      const timedOut = seat.kind === 'cap' && held >= TIME_STOP;
      if (recovered || stopped || timedOut) {
        orders.push({
          side: 'sell',
          symbol,
          qty: pos.qty,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
        selling.add(symbol);
        cooldownUntil.set(symbol, state.seq + COOLDOWN);
        seats.delete(symbol);
      }
    }

    const openSeats = symbols.filter(
      (s) => (state.positions.has(s) && !selling.has(s)) || seats.has(s),
    ).length;
    let free = SEATS - openSeats;

    const seatName = (symbol: string, weight: number, kind: Seat['kind']): boolean => {
      const order = buyOrder(state, symbol, weight);
      if (!order) return false;
      orders.push(order);
      seats.set(symbol, { entrySeq: state.seq, peak: feat.get(symbol)!.close, kind });
      return true;
    };

    // Capitulation seats: deepest volatility-normalised washout first.
    if (free > 0) {
      const candidates = symbols
        .filter((s) => {
          const f = feat.get(s);
          return (
            f !== undefined &&
            !seats.has(s) &&
            !state.positions.has(s) &&
            f.history >= MIN_HISTORY &&
            f.drawdown < -WASHOUT &&
            state.seq >= (cooldownUntil.get(s) ?? -1)
          );
        })
        .sort((a, b) => {
          const fa = feat.get(a)!;
          const fb = feat.get(b)!;
          const score = -fb.drawdown / Math.max(fb.vol, 0.002) -
            (-fa.drawdown / Math.max(fa.vol, 0.002));
          return score !== 0 ? score : a < b ? -1 : 1;
        });
      for (const symbol of candidates) {
        if (free <= 0) break;
        if (seatName(symbol, SEAT_WEIGHT, 'cap')) {
          free--;
          everCapitulated = true;
        }
      }
    }

    // One-shot beta seats if no washout has ever traded.
    if (!everCapitulated && !betaSeated && openSeats === 0 && free > 0) {
      const breadth = symbols.filter((s) => {
        const f = feat.get(s);
        return f !== undefined && f.close > f.ema;
      }).length;
      const strong = state.seq >= 30 && breadth >= 6;
      const forced = state.seq >= 48;
      if (strong || forced) {
        const ranked = symbols
          .filter((s) => feat.has(s) && !seats.has(s) && !state.positions.has(s))
          .filter((s) => !strong || forced || feat.get(s)!.mom12 > 0)
          .sort((a, b) => {
            const d = feat.get(b)!.mom12 - feat.get(a)!.mom12;
            return d !== 0 ? d : a < b ? -1 : 1;
          });
        let seated = 0;
        for (const symbol of ranked) {
          if (free <= 0) break;
          if (seatName(symbol, forced && !strong ? 0.15 : SEAT_WEIGHT, 'beta')) {
            free--;
            seated++;
          }
        }
        if (seated > 0) betaSeated = true;
      }
    }

    // Trade-count insurance: projected trades = orders sent (incl. this
    // reply's exits) + open positions flattened at the end + each new
    // insurance seat's buy and eventual flatten.
    if (state.seq >= 54) {
      const openPositions = symbols.filter(
        (s) => state.positions.has(s) && !selling.has(s),
      ).length;
      let projected = ordersSent + orders.length + openPositions;
      if (projected < 8) {
        const ranked = symbols
          .filter((s) => feat.has(s) && !seats.has(s) && !state.positions.has(s))
          .sort((a, b) => {
            const d = feat.get(b)!.mom12 - feat.get(a)!.mom12;
            return d !== 0 ? d : a < b ? -1 : 1;
          });
        for (const symbol of ranked) {
          if (projected >= 8 || free <= 0) break;
          if (seatName(symbol, 0.15, 'insurance')) {
            free--;
            projected += 2;
          }
        }
      }
    }

    ordersSent += orders.length;
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
