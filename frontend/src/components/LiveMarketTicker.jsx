import React, { useState, useEffect } from 'react';
import { TrendingUp, TrendingDown, Minus, Play, Pause, Activity } from 'lucide-react';
import { useGigw } from '../gigw/GigwContext.jsx';

/**
 * Exchange price ticker (IEX / PXIL / HPX market clearing prices).
 * Reads /api/public/market-ticker once a minute and shows the latest cleared
 * day's Market Clearing Price (MCP ₹/kWh), cleared volume (MW) and the change
 * from the previous cleared day. The prices are a day's clearing results, not
 * a live feed, so the copy says "exchange prices", not "live" or "telemetry".
 *
 * Compliant with WCAG 2.2.2 (Pause / Stop / Hide for scrolling content)
 * and GIGW 3.0 / UX4G accessibility standards.
 */
export default function LiveMarketTicker() {
  const { lang } = useGigw();
  const [data, setData] = useState({ rates: [], latest_date: null, prev_date: null, total_volume_mw: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Two reasons to stop the scroll. A press of Pause holds until Resume is
  // pressed; pointer or focus inside the strip holds only while it is there.
  // Leaving the strip never undoes a manual Pause (WCAG 2.2.2).
  const [manualPaused, setManualPaused] = useState(false);
  const [hoverPaused, setHoverPaused] = useState(false);
  const isPaused = manualPaused || hoverPaused;

  useEffect(() => {
    let mounted = true;
    async function fetchTicker() {
      try {
        setLoading(true);
        const res = await fetch('/api/public/market-ticker');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (mounted) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (mounted) setError(err.message);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    fetchTicker();
    // Refresh periodically (every 60s)
    const interval = setInterval(fetchTicker, 60000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, []);

  // Format date helper (e.g., "18 Aug 2026")
  const formatDate = (isoStr) => {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      return d.toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
    } catch {
      return isoStr;
    }
  };

  // Fixed deep fills, not theme tokens: the tag text is white in both themes,
  // and the tokens lighten in dark mode, which would drop that contrast.
  const getExchangeColor = (exchange) => {
    switch (exchange) {
      case 'IEX': return { bg: '#e0f2fe', text: '#0369a1', border: '#bae6fd', badge: '#0369a1' };
      case 'PXIL': return { bg: '#ffedd5', text: '#c2410c', border: '#fed7aa', badge: '#c2410c' };
      case 'HPX': return { bg: '#dcfce7', text: '#15803d', border: '#bbf7d0', badge: '#15803d' };
      default: return { bg: '#f1f5f9', text: '#334155', border: '#cbd5e1', badge: '#475569' };
    }
  };

  if (loading && !data.rates.length) {
    return (
      <div className="market-ticker-skeleton" aria-live="polite">
        <Activity size={16} className="animate-spin text-sky-600" aria-hidden="true" />
        <span>{lang === 'hi' ? 'एक्सचेंज दरें लोड हो रही हैं…' : 'Loading exchange prices…'}</span>
      </div>
    );
  }

  if (error && !data.rates.length) {
    return null; // Silently hide if offline and no cached rates
  }

  const { rates = [], latest_date, total_volume_mw } = data;
  if (!rates.length) return null;

  return (
    <div 
      className="market-ticker-container" 
      role="region" 
      aria-label={lang === 'hi' ? 'पावर एक्सचेंज दरें' : 'Power exchange clearing prices'}
    >
      <div className="market-ticker-shell">
        {/* What the strip shows and for which cleared day */}
        <div className="market-ticker-badge">
          {/* No pulsing "live" dot: these are a cleared day's results, not a feed. */}
          <span className="ticker-badge-title">
            {lang === 'hi' 
              ? 'एक्सचेंज दरें'
              : lang === 'gu'
              ? 'એક્સચેન્જ દરો'
              : lang === 'mr'
              ? 'एक्सचेंज दर'
              : 'EXCHANGE PRICES'}
          </span>
          <span className="ticker-date-pill" title={`Cleared date: ${latest_date}`}>
            {formatDate(latest_date)}
          </span>
          {total_volume_mw > 0 && (
            <span className="ticker-volume-pill" title={`Total cleared volume on ${formatDate(latest_date)}`}>
              {lang === 'hi' ? `वॉल्यूम: ${total_volume_mw.toLocaleString('en-IN')} MW` : `Vol: ${total_volume_mw.toLocaleString('en-IN')} MW`}
            </span>
          )}
        </div>

        {/* Marquee Ticker Track */}
        <div 
          className="market-ticker-viewport"
          onMouseEnter={() => setHoverPaused(true)}
          onMouseLeave={() => setHoverPaused(false)}
          onFocus={() => setHoverPaused(true)}
          onBlur={() => setHoverPaused(false)}
        >
          <div 
            className={`market-ticker-track ${isPaused ? 'is-paused' : ''}`}
            aria-live="off"
          >
            {/* Duplicated for smooth infinite scroll */}
            {[...rates, ...rates].map((item, idx) => {
              const colors = getExchangeColor(item.exchange);
              const diffVal = Number(item.diff);
              const isUp = diffVal > 0;
              const isDown = diffVal < 0;

              return (
                <div 
                  key={`${item.exchange}-${item.product}-${idx}`} 
                  className="market-ticker-item"
                  // The second copy only fills the loop; a screen reader reads each price once.
                  aria-hidden={idx >= rates.length ? 'true' : undefined}
                  title={`${item.exchange} ${item.product} | MCP: ₹${item.mcp_rate}/kWh | Volume: ${item.volume_mw} MW | Min: ₹${item.min_rate || '—'}, Max: ₹${item.max_rate || '—'}`}
                >
                  <span 
                    className="ticker-exchange-tag"
                    style={{ backgroundColor: colors.badge }}
                  >
                    {item.exchange}
                  </span>

                  <span className="ticker-product-tag">
                    {item.product}
                  </span>

                  <span className="ticker-mcp-val">
                    ₹{item.mcp_rate.toFixed(2)}
                    <span className="ticker-unit">/kWh</span>
                  </span>

                  {diffVal !== 0 ? (
                    <span className={`ticker-delta ${isUp ? 'is-up' : 'is-down'}`}>
                      {isUp ? <TrendingUp size={13} aria-hidden="true" /> : <TrendingDown size={13} aria-hidden="true" />}
                      <span>{isUp ? `+₹${diffVal.toFixed(2)}` : `−₹${Math.abs(diffVal).toFixed(2)}`}</span>
                    </span>
                  ) : (
                    <span className="ticker-delta is-flat">
                      <Minus size={13} aria-hidden="true" />
                      <span>₹0.00</span>
                    </span>
                  )}

                  <span className="ticker-vol-tag">
                    {Math.round(item.volume_mw).toLocaleString('en-IN')} MW
                  </span>

                  <span className="ticker-divider" aria-hidden="true">•</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Ticker Controls (WCAG 2.2.2 Pause/Resume button) */}
        <div className="market-ticker-controls">
          <button
            type="button"
            className="ticker-ctrl-btn"
            onClick={() => setManualPaused(p => !p)}
            aria-label={manualPaused ? (lang === 'hi' ? 'स्क्रोलिंग शुरू करें' : 'Resume ticker scrolling') : (lang === 'hi' ? 'स्क्रोलिंग रोकें' : 'Pause ticker scrolling')}
            title={manualPaused ? 'Resume ticker scrolling' : 'Pause ticker scrolling'}
          >
            {manualPaused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </div>
  );
}
