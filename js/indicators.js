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

  /* Find recent swing highs/lows for support/resistance */
  function findSwings(candles, lookback = 20, pivot = 2) {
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
    return { swingHighs: swingHighs.slice(-5), swingLows: swingLows.slice(-5) };
  }

  /* Determine support & resistance levels around current price */
  function supportResistance(candles, currentPrice) {
    const { swingHighs, swingLows } = findSwings(candles);
    const resistances = swingHighs
      .filter(s => s.price > currentPrice)
      .map(s => s.price)
      .sort((a, b) => a - b);
    const supports = swingLows
      .filter(s => s.price < currentPrice)
      .map(s => s.price)
      .sort((a, b) => b - a);
    return {
      resistance: resistances.length ? resistances[0] : null,
      support: supports.length ? supports[0] : null,
      allResistances: resistances,
      allSupports: supports
    };
  }

  return { ema, sma, macd, rsi, atr, findSwings, supportResistance };
})();
