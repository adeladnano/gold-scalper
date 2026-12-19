/* Decision — analysis engine for Gold Scalper
 * Timeframe priority: M15 > M5 > M1 (M15 wins on conflict)
 * No H1/H4 — scalping only.
 */
const Decision = (() => {
  const LOT_CAP = 0.03;
  const LOT_MIN = 0.01;
  const MIN_SL_DIST = 2.0;        // $2.00 minimum stop distance
  const SL_ATR_MULT = 1.5;        // SL = max(1.5 × ATR(14) M5, $2.00)
  const TP1_R = 1.5;              // TP1 = 1.5 × risk
  const TP2_R = 2.5;              // TP2 = 2.5 × risk
  const RSI_NEUTRAL_LOW = 40;
  const RSI_NEUTRAL_HIGH = 60;
  const HIST_NEAR_ZERO_ATR = 0.1; // |hist| < 10% of ATR → near zero
  const STALE_CANDLE_MS = 15 * 60 * 1000;
  const SR_LOOKBACK = 50;         // S/R from last 50 M15 candles

  function parseCandleTime(datetime) {
    if (!datetime) return NaN;
    const s = String(datetime).trim();
    if (/[Zz]$/.test(s) || /[+-]\d{2}:?\d{2}$/.test(s)) {
      return new Date(s.replace(' ', 'T')).getTime();
    }
    // Twelve Data forex format "YYYY-MM-DD HH:MM:SS" is UTC
    return new Date(s.replace(' ', 'T') + 'Z').getTime();
  }

  /* Market closed: stale last candle (>15 min) or UK weekend
   * (Saturday all day, Sunday before 23:00 UK). */
  function isMarketClosed(lastCandleDatetime, now = new Date()) {
    const lastTime = parseCandleTime(lastCandleDatetime);
    if (isNaN(lastTime)) {
      return { closed: true, reason: 'invalid_candle_time' };
    }
    if (now.getTime() - lastTime > STALE_CANDLE_MS) {
      return { closed: true, reason: 'stale_candle' };
    }
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/London', weekday: 'short' }).format(now);
    const hour = parseInt(
      new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/London', hour: 'numeric', hour12: false }).format(now),
      10
    ) % 24;
    if (weekday === 'Sat') return { closed: true, reason: 'saturday_uk' };
    if (weekday === 'Sun' && hour < 23) return { closed: true, reason: 'sunday_before_23_uk' };
    return { closed: false };
  }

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

    if (b15 === 'bullish' && (b5 === 'bullish' || b5 === 'neutral')) return 'bullish';
    if (b15 === 'bearish' && (b5 === 'bearish' || b5 === 'neutral')) return 'bearish';
    // M15 and M5 conflict — M15 wins
    if (b15 === 'bullish' && b5 === 'bearish') return 'bullish';
    if (b15 === 'bearish' && b5 === 'bullish') return 'bearish';
    if (b15 === 'neutral' && b5 === 'bullish' && b1 !== 'bearish') return 'bullish';
    if (b15 === 'neutral' && b5 === 'bearish' && b1 !== 'bullish') return 'bearish';
    return 'neutral';
  }

  /* Indicator signal from M15 (primary) with M5 confirmation.
   * WAIT when RSI is in the 40–60 neutral zone or |MACD hist| is near zero. */
  function indicatorSignal(tfM15, tfM5) {
    if (!tfM15) return 'wait';
    const c = tfM15.current;
    if (isNaN(c.macdHist) || isNaN(c.rsi)) return 'wait';

    if (c.rsi >= RSI_NEUTRAL_LOW && c.rsi <= RSI_NEUTRAL_HIGH) return 'wait';

    const atrRef = (!isNaN(c.atr) && c.atr > 0) ? c.atr : c.close * 0.001;
    if (Math.abs(c.macdHist) < atrRef * HIST_NEAR_ZERO_ATR) return 'wait';

    const m15Bull = c.macdHist > 0 && c.rsi > 50;
    const m15Bear = c.macdHist < 0 && c.rsi < 50;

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
    // M15 signal but M5 conflicts — M15 priority, downgrade to wait for safety
    if (m15Bull && m5Confirm === -1) return 'wait';
    if (m15Bear && m5Confirm === 1) return 'wait';
    return 'wait';
  }

  /* Support / Resistance from swing highs/lows of the last 50 M15 candles */
  function getSupportResistance(tfM15) {
    if (!tfM15 || tfM15.candles.length < 20) return { support: null, resistance: null };
    const price = tfM15.current.close;
    const recent = tfM15.candles.slice(-SR_LOOKBACK);
    return Indicators.supportResistance(recent, price);
  }

  /* SL = max(1.5 × ATR(14) on M5, $2.00); TP1 = 1.5R; TP2 = 2.5R.
   * Minimum RR 1:1.5 — if an opposing S/R level blocks TP1, no trade. */
  function calculateLevels(direction, entry, atrM5, support, resistance) {
    const atrVal = (!isNaN(atrM5) && atrM5 > 0) ? atrM5 : entry * 0.001;
    const slDist = Math.max(SL_ATR_MULT * atrVal, MIN_SL_DIST);
    const risk = slDist;
    let stopLoss, tp1, tp2;

    if (direction === 'buy') {
      stopLoss = entry - slDist;
      tp1 = entry + risk * TP1_R;
      tp2 = entry + risk * TP2_R;
      if (resistance !== null && resistance !== undefined && resistance > entry && resistance < tp1) {
        return { error: 'rr_below_min', message: 'المقاومة تعيق TP1 — العائد/المخاطرة أقل من 1:1.5' };
      }
    } else if (direction === 'sell') {
      stopLoss = entry + slDist;
      tp1 = entry - risk * TP1_R;
      tp2 = entry - risk * TP2_R;
      if (support !== null && support !== undefined && support < entry && support > tp1) {
        return { error: 'rr_below_min', message: 'الدعم يعيق TP1 — العائد/المخاطرة أقل من 1:1.5' };
      }
    } else {
      return null;
    }

    return { entry, stopLoss, tp1, tp2, atr: atrVal, risk };
  }

  /* Lot size from balance and risk %, hard-capped at 0.03 (this account).
   * XAUUSD: 1 standard lot = 100 oz → P/L per lot per $1 move = $100. */
  function calculateLotSize(balance, riskPct, entry, stopLoss, fixedLots = null) {
    if (fixedLots !== null && fixedLots > 0) {
      if (fixedLots > LOT_CAP) {
        return { lots: LOT_CAP, warning: `حجم الصفقة الثابت (${fixedLots}) يتجاوز الحد الأقصى ${LOT_CAP} — تم تقييده` };
      }
      return { lots: fixedLots, warning: null };
    }
    if (!balance || balance <= 0) return { lots: null, warning: null };
    const riskAmount = balance * (riskPct / 100);
    const stopDistance = Math.abs(entry - stopLoss);
    if (stopDistance <= 0) return { lots: null, warning: null };
    let lots = riskAmount / (stopDistance * 100);
    lots = Math.max(LOT_MIN, Math.floor(lots * 100) / 100);
    if (lots > LOT_CAP) {
      return { lots: LOT_CAP, warning: `الحجم المحسوب (${lots.toFixed(2)}) يتجاوز الحد الأقصى ${LOT_CAP} — تم تقييده` };
    }
    return { lots, warning: null };
  }

  /* Main analysis entry point */
  function analyze(allData, settings, now = new Date()) {
    const tfM15 = analyzeTimeframe(allData.m15);
    const tfM5 = analyzeTimeframe(allData.m5);
    const tfM1 = analyzeTimeframe(allData.m1);

    if (!tfM15 || !tfM5 || !tfM1) {
      return { error: 'insufficient_data', message: 'بيانات غير كافية للتحليل' };
    }

    // Staleness is checked on M1 (1-minute candles — most reliable freshness signal)
    const lastM1 = tfM1.candles[tfM1.candles.length - 1];
    const marketState = isMarketClosed(lastM1.datetime, now);

    const trend = overallTrend(tfM15, tfM5, tfM1);
    const signal = marketState.closed ? 'wait' : indicatorSignal(tfM15, tfM5);
    const sr = getSupportResistance(tfM15);
    const price = tfM15.current.close;
    const atrM5 = tfM5.current.atr;
    const m15candles = tfM15.candles;

    const result = {
      price,
      prevClose: m15candles.length > 1 ? m15candles[m15candles.length - 2].close : null,
      time: m15candles[m15candles.length - 1].datetime,
      marketClosed: marketState.closed,
      marketCloseReason: marketState.closed ? marketState.reason : null,
      timeframes: {
        m15: { close: tfM15.current.close, macdHist: tfM15.current.macdHist, rsi: tfM15.current.rsi, bias: tfM15.bias },
        m5: { close: tfM5.current.close, macdHist: tfM5.current.macdHist, rsi: tfM5.current.rsi, bias: tfM5.bias },
        m1: { close: tfM1.current.close, macdHist: tfM1.current.macdHist, rsi: tfM1.current.rsi, bias: tfM1.bias }
      },
      trend,
      support: sr.support,
      resistance: sr.resistance,
      signal,
      decision: 'wait',
      decisionReason: '',
      levels: null,
      lotSize: null,
      lotWarning: null
    };

    if (marketState.closed) {
      result.decisionReason = 'السوق مغلق — MARKET CLOSED';
      return result;
    }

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
    } else if (signal !== 'wait') {
      decision = 'wait';
      decisionReason = 'الاتجاه محايد — انتظار تأكيد';
    } else {
      decision = 'wait';
      decisionReason = 'لا إشارات واضحة (RSI في المنطقة المحايدة أو MACD قريب من الصفر) — انتظار';
    }

    result.decision = decision;
    result.decisionReason = decisionReason;

    if (decision !== 'wait') {
      const levels = calculateLevels(decision, price, atrM5, sr.support, sr.resistance);
      if (!levels) return result;
      if (levels.error) {
        result.decision = 'wait';
        result.decisionReason = levels.message;
        return result;
      }
      result.levels = levels;
      const lotResult = calculateLotSize(settings.balance, settings.riskPct, levels.entry, levels.stopLoss, settings.fixedLots);
      result.lotSize = lotResult.lots;
      result.lotWarning = lotResult.warning;
    }

    return result;
  }

  return {
    analyze,
    analyzeTimeframe,
    overallTrend,
    indicatorSignal,
    getSupportResistance,
    calculateLevels,
    calculateLotSize,
    isMarketClosed,
    parseCandleTime
  };
})();
