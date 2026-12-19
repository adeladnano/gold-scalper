/* App — UI controller for Gold Scalper */
(() => {
  'use strict';

  // ---- DOM refs ----
  const $ = (id) => document.getElementById(id);
  const els = {
    tickerPrice: $('ticker-price'),
    tickerChange: $('ticker-change'),
    tickerTime: $('ticker-time'),
    connectionStatus: $('connection-status'),
    btnRefresh: $('btn-refresh'),
    btnSettings: $('btn-settings'),
    settingsPanel: $('settings-panel'),
    settingApiKey: $('setting-api-key'),
    settingBalance: $('setting-balance'),
    settingRisk: $('setting-risk'),
    settingLots: $('setting-lots'),
    btnSaveSettings: $('btn-save-settings'),
    btnClearSettings: $('btn-clear-settings'),
    decisionContent: $('decision-content'),
    messageArea: $('message-area'),
    tfM15: $('tf-m15'),
    tfM5: $('tf-m5'),
    tfM1: $('tf-m1')
  };

  let lastAnalysis = null;
  let refreshTimer = null;

  // ---- Service worker ----
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }

  // ---- UI helpers ----
  function showMessage(text, type = 'info', duration = 4000) {
    els.messageArea.textContent = text;
    els.messageArea.className = `message-area ${type}`;
    if (duration > 0) {
      setTimeout(() => els.messageArea.classList.add('hidden'), duration);
    }
  }

  function hideMessage() {
    els.messageArea.classList.add('hidden');
  }

  function setConnection(status) {
    els.connectionStatus.className = `status-dot status-${status}`;
  }

  function fmtPrice(v) {
    if (v === null || v === undefined || isNaN(v)) return '--';
    return v.toFixed(2);
  }

  function fmtSigned(v, digits = 2) {
    if (v === null || v === undefined || isNaN(v)) return '--';
    const sign = v >= 0 ? '+' : '';
    return sign + v.toFixed(digits);
  }

  function trendLabel(bias) {
    return { bullish: 'صاعد', bearish: 'هابط', neutral: 'محايد' }[bias] || '---';
  }

  function trendClass(bias) {
    return { bullish: 'trend-bullish', bearish: 'trend-bearish', neutral: 'trend-neutral' }[bias] || '';
  }

  function decisionLabel(d) {
    return { buy: 'شراء', sell: 'بيع', wait: 'انتظار' }[d] || '---';
  }

  // ---- Settings ----
  function loadSettingsIntoForm() {
    els.settingApiKey.value = Storage.getApiKey();
    const bal = Storage.getBalance();
    els.settingBalance.value = bal > 0 ? bal : '';
    els.settingRisk.value = Storage.getRiskPct();
    const lots = Storage.getFixedLots();
    els.settingLots.value = lots !== null ? lots : '';
  }

  function saveSettingsFromForm() {
    Storage.setApiKey(els.settingApiKey.value.trim());
    const bal = parseFloat(els.settingBalance.value);
    Storage.setBalance(isNaN(bal) ? 0 : bal);
    const risk = parseFloat(els.settingRisk.value);
    Storage.setRiskPct(isNaN(risk) ? 2 : Math.min(10, Math.max(0.1, risk)));
    const lotsRaw = els.settingLots.value.trim();
    const lots = lotsRaw === '' ? null : parseFloat(lotsRaw);
    Storage.setFixedLots(lots !== null && !isNaN(lots) && lots > 0 ? lots : null);
    showMessage('تم حفظ الإعدادات ✓', 'success');
    els.settingsPanel.classList.add('hidden');
  }

  function getSettings() {
    return {
      apiKey: Storage.getApiKey(),
      balance: Storage.getBalance(),
      riskPct: Storage.getRiskPct(),
      fixedLots: Storage.getFixedLots()
    };
  }

  // ---- Timeframes table ----
  function renderTimeframes(result) {
    const rows = [
      { el: els.tfM15, data: result.timeframes.m15 },
      { el: els.tfM5, data: result.timeframes.m5 },
      { el: els.tfM1, data: result.timeframes.m1 }
    ];
    rows.forEach(({ el, data }) => {
      el.querySelector('.tf-close').textContent = fmtPrice(data.close);
      el.querySelector('.tf-macd').textContent = fmtSigned(data.macdHist, 3);
      el.querySelector('.tf-rsi').textContent = isNaN(data.rsi) ? '--' : data.rsi.toFixed(1);
      const trendEl = el.querySelector('.tf-trend');
      trendEl.textContent = trendLabel(data.bias);
      trendEl.className = `tf-trend ${trendClass(data.bias)}`;
    });
  }

  // ---- Decision card ----
  function renderDecision(result) {
    if (result.marketClosed) {
      const reasons = {
        stale_candle: 'آخر شمعة أقدم من 15 دقيقة — لا توجد بيانات حديثة',
        saturday_uk: 'السبت بتوقيت UK — السوق مغلق',
        sunday_before_23_uk: 'الأحد قبل 23:00 بتوقيت UK — السوق مغلق',
        invalid_candle_time: 'تعذر قراءة وقت آخر شمعة'
      };
      const reason = reasons[result.marketCloseReason] || 'السوق مغلق';
      els.decisionContent.innerHTML = `
        <div class="decision-banner closed">
          MARKET CLOSED
          <small>${reason} — لا إشارات تداول</small>
        </div>
        ${decisionRows(result, true)}
      `;
      return;
    }

    const d = result.decision;
    const bannerClass = d === 'buy' ? 'buy' : d === 'sell' ? 'sell' : 'wait';
    const bannerText = d === 'buy' ? 'شراء BUY' : d === 'sell' ? 'بيع SELL' : 'انتظار WAIT';

    let html = `
      <div class="decision-banner ${bannerClass}">
        ${bannerText}
        <small>${result.decisionReason}</small>
      </div>
    `;
    html += decisionRows(result, false);
    if (result.lotWarning) {
      html += `<div class="lot-warning">⚠ ${result.lotWarning}</div>`;
    }
    els.decisionContent.innerHTML = html;
  }

  function decisionRows(result, closed) {
    const d = result.decision;
    const trendText = trendLabel(result.trend);
    const trendCls = result.trend === 'bullish' ? 'bullish' : result.trend === 'bearish' ? 'bearish' : 'neutral';
    const signalText = result.signal === 'buy' ? 'شراء' : result.signal === 'sell' ? 'بيع' : 'محايد';
    const signalCls = result.signal === 'buy' ? 'bullish' : result.signal === 'sell' ? 'bearish' : 'neutral';

    const rows = [
      ['الاتجاه العام', `<span class="decision-value ${trendCls}">${trendText}</span>`],
      ['الدعم', `<span class="decision-value">${fmtPrice(result.support)}</span>`],
      ['المقاومة', `<span class="decision-value">${fmtPrice(result.resistance)}</span>`],
      ['إشارة المؤشرات', `<span class="decision-value ${closed ? 'neutral' : signalCls}">${closed ? '—' : signalText}</span>`],
      ['القرار', `<span class="decision-value ${closed ? 'neutral' : trendCls}">${closed ? 'MARKET CLOSED' : decisionLabel(d)}</span>`]
    ];

    if (!closed && d !== 'wait' && result.levels) {
      const lv = result.levels;
      rows.push(['نقطة الدخول', `<span class="decision-value">${fmtPrice(lv.entry)}</span>`]);
      rows.push(['وقف الخسارة', `<span class="decision-value danger-text">${fmtPrice(lv.stopLoss)}</span>`]);
      rows.push(['الهدف الأول TP1 (1.5R)', `<span class="decision-value success-text">${fmtPrice(lv.tp1)}</span>`]);
      rows.push(['الهدف الثاني TP2 (2.5R)', `<span class="decision-value success-text">${fmtPrice(lv.tp2)}</span>`]);
      rows.push(['حجم الصفقة', `<span class="decision-value">${result.lotSize !== null ? result.lotSize.toFixed(2) + ' lot' : '---'}</span>`]);
    } else {
      rows.push(['نقطة الدخول', '<span class="decision-value">---</span>']);
      rows.push(['وقف الخسارة', '<span class="decision-value">---</span>']);
      rows.push(['الهدف الأول TP1', '<span class="decision-value">---</span>']);
      rows.push(['الهدف الثاني TP2', '<span class="decision-value">---</span>']);
      rows.push(['حجم الصفقة', '<span class="decision-value">---</span>']);
    }

    return rows.map(([label, value]) => `
      <div class="decision-row">
        <span class="decision-label">${label}</span>
        <span>${value}</span>
      </div>
    `).join('');
  }

  // ---- Ticker ----
  function renderTicker(result) {
    els.tickerPrice.textContent = fmtPrice(result.price);
    if (result.prevClose) {
      const diff = result.price - result.prevClose;
      const pct = (diff / result.prevClose) * 100;
      els.tickerChange.textContent = `${fmtSigned(diff)} (${fmtSigned(pct)}%)`;
      els.tickerChange.className = `ticker-change ${diff >= 0 ? 'positive' : 'negative'}`;
    } else {
      els.tickerChange.textContent = '--';
      els.tickerChange.className = 'ticker-change';
    }
    els.tickerTime.textContent = result.marketClosed
      ? 'MARKET CLOSED — السوق مغلق'
      : `آخر شمعة M15: ${result.time || '--'}`;
  }

  // ---- Main refresh ----
  async function refresh() {
    const settings = getSettings();
    if (!settings.apiKey) {
      showMessage('يرجى إضافة مفتاح API في الإعدادات أولاً', 'warning', 0);
      els.settingsPanel.classList.remove('hidden');
      return;
    }

    setConnection('online');
    els.btnRefresh.disabled = true;
    els.btnRefresh.style.opacity = '0.5';
    hideMessage();

    try {
      const allData = await Api.fetchAllTimeframes(settings.apiKey);
      const result = Decision.analyze(allData, settings);

      if (result.error) {
        showMessage(result.message || 'خطأ في التحليل', 'error');
        setConnection('error');
        return;
      }

      lastAnalysis = result;
      renderTicker(result);
      renderTimeframes(result);
      renderDecision(result);
      setConnection('online');
      if (result.marketClosed) {
        showMessage('MARKET CLOSED — السوق مغلق', 'warning', 0);
      } else {
        showMessage('تم التحديث بنجاح ✓', 'success', 2000);
      }
    } catch (err) {
      console.error(err);
      setConnection('error');
      const msg = err.message && err.message.includes('API')
        ? 'مفتاح API غير صالح أو exceededQuota'
        : 'فشل في جلب البيانات — تحقق من الاتصال';
      showMessage(msg, 'error', 0);
    } finally {
      els.btnRefresh.disabled = false;
      els.btnRefresh.style.opacity = '1';
    }
  }

  // ---- Event listeners ----
  els.btnRefresh.addEventListener('click', refresh);
  els.btnSettings.addEventListener('click', () => {
    els.settingsPanel.classList.toggle('hidden');
    if (!els.settingsPanel.classList.contains('hidden')) {
      loadSettingsIntoForm();
    }
  });
  els.btnSaveSettings.addEventListener('click', saveSettingsFromForm);
  els.btnClearSettings.addEventListener('click', () => {
    Storage.clearAll();
    loadSettingsIntoForm();
    showMessage('تم مسح الإعدادات', 'info');
  });

  // Auto-refresh every 60 seconds when API key is set
  function startAutoRefresh() {
    if (refreshTimer) clearInterval(refreshTimer);
    if (Storage.getApiKey()) {
      refreshTimer = setInterval(() => {
        if (!els.settingsPanel.classList.contains('hidden')) return;
        refresh();
      }, 60000);
    }
  }

  // ---- Init ----
  function init() {
    loadSettingsIntoForm();
    const hasKey = !!Storage.getApiKey();
    setConnection(hasKey ? 'online' : 'offline');
    if (hasKey) {
      refresh();
      startAutoRefresh();
    }
  }

  init();
})();
