/* Decision — analysis engine for Gold Scalper
 * Timeframe priority: M15 > M5 > M1 (M15 wins on conflict)
 * No H1/H4 — scalping only.
 */
const Decision = (() => {

  function analyzeTimeframe(candles) {
    if (!candles || candles.length < 30) return null;
    const closes = candles.map(c => c.close);
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);

    const macdData = Indicators.macd(closes, 12, 26, 9);
    const rsiData = Indicators.rsi(closes, 14);
    const atrData = Indicators.atr(highs, lows, closes, 14);
    const ema50 = Indicators.ema(closes, 50);

    const last = candles.length - 1;
    const current = {
      close: closes[last],
      macd: macdData.macdLine[last],
      macdSignal: macdData.signalLine[last],
      macdHist: macdData.histogram[last],
      rsi: rsiData[last],
      atr: atrData[last],
      ema50: ema50[last]
    };

    // Timeframe bias
    let bias = 'neutral';
    if (!isNaN(current.macdHist) && !isNaN(current.rsi)) {
      const macdBull = current.macdHist > 0;
      const macdBear = current.macdHist < 0;
      const rsiBull = current.rsi > 50;
      const rsiBear = current.rsi < 50;
      if ((macdBull && rsiBull) || (macdBull && current.close > current.ema50)) bias = 'bullish';
      else if ((macdBear && rsiBear) || (macdBear && current.close < current.ema50)) bias = 'bearish';
    }

    return { current, bias, macdData, rsiData, atrData, candles };
  }

  /* Overall trend: M15 has priority, then M5, M1 for confirmation */
  function overallTrend(tfM15, tfM5, tfM1) {
    if (!tfM15) return 'neutral';
    const b15 = tfM15.bias;
    const b5 = tfM5 ? tfM5.bias : 'neutral';
    const b1 = tfM1 ? tfM1.bias : 'neutral';

    // M15 priority: if M15 has a clear bias, lead with it
    if (b15 === 'bullish' && (b5 === 'bullish' || b5 === 'neutral')) return 'bullish';
    if (b15 === 'bearish' && (b5 === 'bearish' || b5 === 'neutral')) return 'bearish';
    // If M15 and M5 conflict, M15 wins
    if (b15 === 'bullish' && b5 === 'bearish') return 'bullish';
    if (b15 === 'bearish' && b5 === 'bullish') return 'bearish';
    // M15 neutral, look at M5
    if (b15 === 'neutral' && b5 === 'bullish' && b1 !== 'bearish') return 'bullish';
    if (b15 === 'neutral' && b5 === 'bearish' && b1 !== 'bullish') return 'bearish';
    return 'neutral';
  }

  /* Indicator signal from M15 (primary) with M5 confirmation */
  function indicatorSignal(tfM15, tfM5) {
    if (!tfM15) return 'wait';
    const c = tfM15.current;
    if (isNaN(c.macdHist) || isNaN(c.rsi)) return 'wait';

    const m15Bull = c.macdHist > 0 && c.rsi > 50;
    const m15Bear = c.macdHist < 0 && c.rsi < 50;

    // M5 confirmation (optional — M15 alone is enough for a signal)
    let m5Confirm = 0;
    if (tfM5) {
      const c5 = tfM5.current;
      if (!isNaN(c5.macdHist) && !isNaN(c5.rsi)) {
        if (c5.macdHist > 0 && c5.rsi > 50) m5Confirm = 1;
        else if (c5.macdHist < 0 && c5.rsi < 50) m5Confirm = -1;
      }
    }

    if (m15Bull && m5Confirm >= 0) return 'buy';
    if (m15Bear && m5Confirm <= 0) return 'sell';
    // M15 signal but M5 conflicts — M15 priority, but downgrade to wait for safety
    if (m15Bull && m5Confirm === -1) return 'wait';
    if (m15Bear && m5Confirm === 1) return 'wait';
    return 'wait';
  }

  /* Support / Resistance from M15 candles */
  function getSupportResistance(tfM15) {
    if (!tfM15 || tfM15.candles.length < 20) return { support: null, resistance: null };
    const price = tfM15.current.close;
    return Indicators.supportResistance(tfM15.candles, price);
  }

  /* Calculate entry, SL, TP1, TP2 based on decision direction */
  function calculateLevels(direction, entry, atr, support, resistance) {
    const atrVal = (!isNaN(atr) && atr > 0) ? atr : entry * 0.001; // fallback 0.1%
    let stopLoss, tp1, tp2;

    if (direction === 'buy') {
      // SL below entry: max of 1.5 ATR or recent support
      let slDist = atrVal * 1.5;
      if (support && support < entry) {
        const supportDist = entry - support;
        slDist = Math.max(slDist, supportDist * 1.1);
      }
      stopLoss = entry - slDist;
      const risk = entry - stopLoss;
      tp1 = entry + risk * 1.0;
      tp2 = entry + risk * 2.0;
      // Cap TP2 at resistance if too close
      if (resistance && resistance > entry && resistance < tp2) {
        tp2 = resistance - atrVal * 0.2;
        if (tp2 <= tp1) tp2 = entry + risk * 1.5;
      }
    } else if (direction === 'sell') {
      let slDist = atrVal * 1.5;
      if (resistance && resistance > entry) {
        const resDist = resistance - entry;
        slDist = Math.max(slDist, resDist * 1.1);
      }
      stopLoss = entry + slDist;
      const risk = stopLoss - entry;
      tp1 = entry - risk * 1.0;
      tp2 = entry - risk * 2.0;
      if (support && support < entry && support > tp2) {
        tp2 = support + atrVal * 0.2;
        if (tp2 >= tp1) tp2 = entry - risk * 1.5;
      }
    } else {
      return null;
    }

    return { entry, stopLoss, tp1, tp2, atr: atrVal };
  }

  /* Lot size from account balance, risk %, and stop distance
   * XAUUSD: 1 standard lot = 100 oz. P/L per lot per $1 move = $100.
   */
  function calculateLotSize(balance, riskPct, entry, stopLoss, fixedLots = null) {
    if (fixedLots !== null && fixedLots > 0) return fixedLots;
    if (!balance || balance <= 0) return null;
    const riskAmount = balance * (riskPct / 100);
    const stopDistance = Math.abs(entry - stopLoss);
    if (stopDistance <= 0) return null;
    // lots = riskAmount / (stopDistance × 100 oz per lot)
    const lots = riskAmount / (stopDistance * 100);
    return Math.max(0.01, Math.floor(lots * 100) / 100);
  }

  /* Main analysis entry point */
  function analyze(allData, settings) {
    const tfM15 = analyzeTimeframe(allData.m15);
    const tfM5 = analyzeTimeframe(allData.m5);
    const tfM1 = analyzeTimeframe(allData.m1);

    if (!tfM15 || !tfM5 || !tfM1) {
      return { error: 'insufficient_data', message: 'بيانات غير كافية للتحليل' };
    }

    const trend = overallTrend(tfM15, tfM5, tfM1);
    const signal = indicatorSignal(tfM15, tfM5);
    const sr = getSupportResistance(tfM15);
    const price = tfM15.current.close;
    const atr = tfM5.current.atr; // use M5 ATR for stop distance (scalping)

    // Decision logic: trend + signal must align, otherwise WAIT
    let decision = 'wait';
    let decisionReason = '';

    if (signal === 'buy' && trend === 'bullish') {
      decision = 'buy';
      decisionReason = 'اتجاه صاعد + إشارة شراء على م15';
    } else if (signal === 'sell' && trend === 'bearish') {
      decision = 'sell';
      decisionReason = 'اتجاه هابط + إشارة بيع على م15';
    } else if (signal !== 'wait' && trend !== 'neutral' &&
               ((signal === 'buy' && trend === 'bearish') || (signal === 'sell' && trend === 'bullish'))) {
      decision = 'wait';
      decisionReason = 'تعارض بين الاتجاه والإشارة';
    } else {
      decision = 'wait';
      decisionReason = 'لا توجد إشارات واضحة — انتظار';
    }

    const result = {
      price,
      time: tfM15.candles[tfM15.candles.length - 1].datetime,
      timeframes: {
        m15: { close: tfM15.current.close, macdHist: tfM15.current.macdHist, rsi: tfM15.current.rsi, bias: tfM15.bias },
        m5: { close: tfM5.current.close, macdHist: tfM5.current.macdHist, rsi: tfM5.current.rsi, bias: tfM5.bias },
        m1: { close: tfM1.current.close, macdHist: tfM1.current.macdHist, rsi: tfM1.current.rsi, bias: tfM1.bias }
      },
      trend,
      support: sr.support,
      resistance: sr.resistance,
      signal,
      decision,
      decisionReason,
      levels: null,
      lotSize: null
    };

    if (decision !== 'wait') {
      const levels = calculateLevels(decision, price, atr, sr.support, sr.resistance);
      result.levels = levels;
      const lots = calculateLotSize(
        settings.balance,
        settings.riskPct,
        levels.entry,
        levels.stopLoss,
        settings.fixedLots
      );
      result.lotSize = lots;
    }

    return result;
  }

  return { analyze, analyzeTimeframe, overallTrend, indicatorSignal, calculateLotSize };
})();
