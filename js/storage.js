/* Storage — localStorage wrapper for settings */
const Storage = (() => {
  const KEYS = {
    API_KEY: 'gs_api_key',
    BALANCE: 'gs_balance',
    RISK_PCT: 'gs_risk_pct',
    FIXED_LOTS: 'gs_fixed_lots'
  };

  function get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  }

  function remove(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }

  return {
    getApiKey: () => get(KEYS.API_KEY) || '',
    setApiKey: (v) => set(KEYS.API_KEY, v),
    getBalance: () => parseFloat(get(KEYS.BALANCE)) || 0,
    setBalance: (v) => set(KEYS.BALANCE, String(v)),
    getRiskPct: () => parseFloat(get(KEYS.RISK_PCT)) || 2,
    setRiskPct: (v) => set(KEYS.RISK_PCT, String(v)),
    getFixedLots: () => {
      const v = parseFloat(get(KEYS.FIXED_LOTS));
      return isNaN(v) ? null : v;
    },
    setFixedLots: (v) => v === null || v === '' ? remove(KEYS.FIXED_LOTS) : set(KEYS.FIXED_LOTS, String(v)),
    clearAll: () => Object.values(KEYS).forEach(remove)
  };
})();
