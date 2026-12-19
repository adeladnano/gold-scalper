/* Indicators — MACD, RSI, ATR, EMA, SMA calculations */
const Indicators = (() => {

  function ema(values, period) {
    if (values.length < period) return new Array(values.length).fill(NaN);
    const k = 2 / (period + 1);
    const result = new Array(values.length).fill(NaN);
    let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
    result[period - 1] = prev;
    for (let i = period; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      result[i] = prev;
    }
    return result;
  }

  function sma(values, period) {
    const result = new Array(values.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) result[i] = sum / period;
    }
    return result;
  }

  function macd(closes, fast = 12, slow = 26, signal = 9) {
    const emaFast = ema(closes, fast);
    const emaSlow = ema(closes, slow);
    const macdLine = closes.map((_, i) =>
      (!isNaN(emaFast[i]) && !isNaN(emaSlow[i])) ? emaFast[i] - emaSlow[i] : NaN
    );
    // Signal line = EMA of macdLine (skip leading NaNs)
    const validIndices = [];
    const validValues = [];
    macdLine.forEach((v, i) => { if (!isNaN(v)) { validIndices.push(i); validValues.push(v); } });
    const signalValid = ema(validValues, signal);
    const signalLine = new Array(closes.length).fill(NaN);
    validIndices.forEach((idx, j) => { signalLine[idx] = signalValid[j]; });
    const histogram = macdLine.map((v, i) =>
      (!isNaN(v) && !isNaN(signalLine[i])) ? v - signalLine[i] : NaN
    );
    return { macdLine, signalLine, histogram };
  }

  function rsi(closes, period = 14) {
    const result = new Array(closes.length).fill(NaN);
    if (closes.length <= period) return result;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gains += diff; else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    result[period] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      result[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));
    }
    return result;
  }

  function atr(highs, lows, closes, period = 14) {
    const result = new Array(closes.length).fill(NaN);
    if (closes.length <= period) return result;
    const tr = [NaN];
    for (let i = 1; i < closes.length; i++) {
      const t = Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1])
      );
      tr.push(t);
    }
    let prevAtr = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
    result[period] = prevAtr;
    for (let i = period + 1; i < closes.length; i++) {
      prevAtr = (prevAtr * (period - 1) + tr[i]) / period;
      result[i] = prevAtr;
    }
    return result;
  }

  /* Pivot swing highs/lows across ALL candles (no truncation). */
  function findSwings(candles, pivot = 2) {
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const swingHighs = [];
    const swingLows = [];
    for (let i = pivot; i < candles.length - pivot; i++) {
      let isHigh = true, isLow = true;
      for (let j = 1; j <= pivot; j++) {
        if (highs[i] <= highs[i - j] || highs[i] <= highs[i + j]) isHigh = false;
        if (lows[i] >= lows[i - j] || lows[i] >= lows[i + j]) isLow = false;
      }
      if (isHigh) swingHighs.push({ price: highs[i], index: i });
      if (isLow) swingLows.push({ price: lows[i], index: i });
    }
    return { swingHighs, swingLows };
  }

  /* Support & resistance reflecting the real range of the given candles.
   * Resistance = highest swing high above price; support = lowest swing low
   * below price. If fewer than 2 swings of a type are found, fall back to
   * the highest high / lowest low of the candles. An extreme from the most
   * recent `pivot` candles is unconfirmed current price action (a breakout
   * at the range edge), so it is not treated as a level in the way. */
  function supportResistance(candles, currentPrice, pivot = 2) {
    const { swingHighs, swingLows } = findSwings(candles, pivot);
    const n = candles.length;
    let hiIdx = 0;
    let loIdx = 0;
    for (let i = 1; i < n; i++) {
      if (candles[i].high > candles[hiIdx].high) hiIdx = i;
      if (candles[i].low < candles[loIdx].low) loIdx = i;
    }
    const highestHigh = candles[hiIdx].high;
    const lowestLow = candles[loIdx].low;
    const highEstablished = hiIdx < n - pivot;
    const lowEstablished = loIdx < n - pivot;

    let resistance = null;
    let support = null;

    if (swingHighs.length >= 2) {
      const above = swingHighs.filter(s => s.price > currentPrice);
      resistance = above.length
        ? Math.max(...above.map(s => s.price))
        : (highEstablished && highestHigh > currentPrice ? highestHigh : null);
    } else {
      resistance = highEstablished && highestHigh > currentPrice ? highestHigh : null;
    }

    if (swingLows.length >= 2) {
      const below = swingLows.filter(s => s.price < currentPrice);
      support = below.length
        ? Math.min(...below.map(s => s.price))
        : (lowEstablished && lowestLow < currentPrice ? lowestLow : null);
    } else {
      support = lowEstablished && lowestLow < currentPrice ? lowestLow : null;
    }

    return { resistance, support };
  }

  return { ema, sma, macd, rsi, atr, findSwings, supportResistance };
})();
