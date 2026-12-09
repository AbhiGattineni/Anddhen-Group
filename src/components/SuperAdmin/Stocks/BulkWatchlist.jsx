import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { callFunction } from 'src/services/connector/functions';
import { saveCompany } from 'src/services/stocks/stocks';
import { addToWatchlist } from 'src/services/stocks/watchlist';

/**
 * Paste a list of company names (one per line), confirm the listed stock each
 * one matched, then add them all to the watchlist at today's price. Each add
 * goes through the same addToWatchlist Cloud Function as a single add.
 */

const PREFER = ['NSE', 'BSE'];

// "- Happiest mind." / "Sle - Cyient" / "'' - NSE" -> the name itself.
const cleanLine = line =>
  line
    .replace(/^\s*(?:["'`]{1,2}|[-*•\d.)]+|\w{1,3}\s*-)\s*/u, '')
    .replace(/^\s*-\s*/, '')
    .replace(/[.\s]+$/, '')
    .trim();

const exchangeFor = sym => (sym.endsWith('.BO') ? 'BSE' : sym.endsWith('.NS') ? 'NSE' : '');

export default function BulkWatchlist({ user, companies, watchlist, onCompaniesChange, onClose }) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState([]); // { name, results, choice, status, note }
  const [busy, setBusy] = useState(false);

  const setRow = (i, patch) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const find = async () => {
    const seen = new Set();
    const names = text
      .split(/\r?\n/)
      .map(cleanLine)
      .filter(n => n.length >= 2 && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
    const initial = names.map(name => ({ name, results: null, choice: '', status: 'searching' }));
    setRows(initial);
    setBusy(true);
    // A few searches at a time.
    for (let i = 0; i < names.length; i += 3) {
      await Promise.all(
        names.slice(i, i + 3).map(async (name, k) => {
          const idx = i + k;
          try {
            const res = await callFunction('searchSymbols', { query: name });
            const results = (res.results || []).slice(0, 8);
            const best = results.find(r => PREFER.includes(r.exchange)) || results[0] || null;
            setRow(idx, {
              results,
              choice: best ? best.symbol : '',
              status: best ? 'ready' : 'nomatch',
            });
          } catch (e) {
            setRow(idx, { results: [], choice: '', status: 'nomatch', note: 'Search failed' });
          }
        })
      );
    }
    setBusy(false);
  };

  const companyForSymbol = sym =>
    companies.find(c => String(c.ticker || '').toUpperCase() === sym.toUpperCase());

  const addAll = async () => {
    setBusy(true);
    let created = false;
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      if (!r.choice || r.status === 'added' || r.status === 'exists') continue;
      const pick = (r.results || []).find(x => x.symbol === r.choice);
      setRow(i, { status: 'adding', note: '' });
      try {
        let company = companyForSymbol(r.choice);
        if (company && watchlist[company.id]) {
          setRow(i, {
            status: 'exists',
            note: `Already on watchlist (${watchlist[company.id].alias})`,
          });
          continue;
        }
        if (!company) {
          company = await saveCompany({
            name: pick?.name || r.name,
            ticker: r.choice.toUpperCase(),
            exchange: pick?.exchange || exchangeFor(r.choice),
            sector: '',
          });
          created = true;
        }
        const w = await addToWatchlist(user.uid, company.id);
        setRow(i, {
          status: 'added',
          note: `${w.currency} ${Number(w.price).toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
        });
      } catch (e) {
        setRow(i, {
          status: e?.code === 'functions/already-exists' ? 'exists' : 'failed',
          note: e?.message || 'Failed',
        });
      }
    }
    if (created) await onCompaniesChange();
    setBusy(false);
  };

  const ready = rows.filter(r => r.choice && !['added', 'exists'].includes(r.status)).length;
  const done = rows.filter(r => r.status === 'added').length;
  const STATUS = {
    searching: ['text-muted', 'Searching…'],
    ready: ['text-muted', ''],
    nomatch: ['text-warning', 'No match — skipped'],
    adding: ['text-primary', 'Adding…'],
    added: ['text-success', 'Added'],
    exists: ['text-secondary', 'Already watched'],
    failed: ['text-danger', 'Failed'],
  };

  return (
    <div className="mb-3 p-3 bg-light rounded">
      <div className="d-flex justify-content-between align-items-center mb-2">
        <strong>Bulk add to watchlist</strong>
        <button type="button" className="btn btn-sm btn-link" onClick={onClose}>
          Close
        </button>
      </div>
      {rows.length === 0 ? (
        <>
          <textarea
            className="form-control form-control-sm"
            rows={8}
            placeholder={'One company per line, e.g.\nHappiest Minds\nCyient\nCoal India'}
            value={text}
            onChange={e => setText(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm stk-btn mt-2"
            disabled={!text.trim() || busy}
            onClick={find}
          >
            Find stocks
          </button>
        </>
      ) : (
        <>
          <div className="small text-muted mb-2">
            Check each match (or pick another / Skip), then add. Today&apos;s price is recorded for
            each one.
          </div>
          <div className="table-responsive" style={{ maxHeight: 420 }}>
            <table className="table table-sm align-middle mb-2">
              <thead>
                <tr>
                  <th>You wrote</th>
                  <th>Stock</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const [cls, label] = STATUS[r.status] || ['', ''];
                  return (
                    <tr key={r.name}>
                      <td className="small">{r.name}</td>
                      <td style={{ minWidth: 260 }}>
                        {r.results && r.results.length > 0 ? (
                          <select
                            className="form-select form-select-sm"
                            value={r.choice}
                            disabled={busy || ['added', 'exists'].includes(r.status)}
                            onChange={e =>
                              setRow(i, {
                                choice: e.target.value,
                                status: e.target.value ? 'ready' : 'nomatch',
                              })
                            }
                          >
                            <option value="">Skip</option>
                            {r.results.map(x => (
                              <option key={x.symbol} value={x.symbol}>
                                {x.symbol} · {x.name}
                                {x.exchange ? ` (${x.exchange})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="small text-muted">
                            {r.results === null ? '…' : 'Not found'}
                          </span>
                        )}
                      </td>
                      <td className={`small ${cls}`}>
                        {label}
                        {r.note ? ` ${r.note}` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="d-flex flex-wrap gap-2 align-items-center">
            <button
              type="button"
              className="btn btn-sm stk-btn"
              disabled={busy || ready === 0}
              onClick={addAll}
            >
              {busy ? 'Working…' : `Add ${ready} to watchlist`}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              disabled={busy}
              onClick={() => setRows([])}
            >
              Edit list
            </button>
            {done > 0 && <span className="small text-success">{done} added</span>}
          </div>
        </>
      )}
    </div>
  );
}

BulkWatchlist.propTypes = {
  user: PropTypes.shape({ uid: PropTypes.string }).isRequired,
  companies: PropTypes.array.isRequired,
  watchlist: PropTypes.object.isRequired,
  onCompaniesChange: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};
