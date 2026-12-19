/* API — Twelve Data time series fetching for XAU/USD */
const Api = (() => {
  const BASE_URL = 'https://api.twelvedata.com/time_series';
  const SYMBOL = 'XAU/USD';

  const INTERVALS = {
    m1: '1min',
    m5: '5min',
    m15: '15min'
  };

  async function fetchTimeSeries(apiKey, interval, outputsize = 100) {
    const params = new URLSearchParams({
      symbol: SYMBOL,
      interval: INTERVALS[interval],
      outputsize: String(outputsize),
      apikey: apiKey,
      format: 'JSON',
      order: 'ASC'
    });
    const url = `${BASE_URL}?${params}`;
    const response = await fetch(url);
    const data = await response.json();

    if (data.status === 'error') {
      throw new Error(data.message || 'API error');
    }
    if (!data.values || !Array.isArray(data.values)) {
      throw new Error('Invalid response format');
    }

    return data.values.map(v => ({
      datetime: v.datetime,
      open: parseFloat(v.open),
      high: parseFloat(v.high),
      low: parseFloat(v.low),
      close: parseFloat(v.close),
      volume: parseFloat(v.volume) || 0
    }));
  }

  async function fetchAllTimeframes(apiKey) {
    const [m15, m5, m1] = await Promise.all([
      fetchTimeSeries(apiKey, 'm15', 100),
      fetchTimeSeries(apiKey, 'm5', 100),
      fetchTimeSeries(apiKey, 'm1', 100)
    ]);
    return { m15, m5, m1 };
  }

  return { fetchTimeSeries, fetchAllTimeframes, INTERVALS };
})();
