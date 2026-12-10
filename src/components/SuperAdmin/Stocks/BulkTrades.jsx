import React, { useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Button, Form } from 'react-bootstrap';
import { callFunction } from 'src/services/connector/functions';
import { createTrade, ensureMyAlias, MARKETS } from 'src/services/stocks/tradeJournal';
import { mapSector, OTHER, SECTORS } from 'src/services/stocks/sectors';

/**
 * Bulk import of buy trades into the Trade Journal, posted under the signed-in
 * user's own alias (e.g. old holdings from a broker app).
 * One line per stock:  TICKER, quantity, price[, YYYY-MM-DD]  (or TICKER,
 * price for 1 share). The quantity is private to the importer; everyone else
 * sees each trade as 1 share.
 * Tickers Yahoo doesn't know (delisted, renamed) are still added so every
 * holding stays visible; a 0 price (e.g. demerger shares) is recorded as 0.01.
 */
const MIN_PRICE = 0.01;

const SUFFIX = { IN: '.NS', GB: '.L', CA: '.TO', AU: '.AX', HK: '.HK', JP: '.T', SG: '.SI' };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parse(text, defaultDate) {
  return text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .map((line, i) => {
      const parts = line
        .split(/[,\t]+|\s{2,}|\s(?=\d)/)
        .map(s => s.trim())
        .filter(Boolean);
      const [ticker = '', ...rest] = parts;
      const date = rest.find(x => DATE_RE.test(x)) || '';
      const nums = rest.filter(x => !DATE_RE.test(x));
      const price = nums.length ? nums[nums.length - 1] : '';
      const qty = nums.length > 1 ? Number(String(nums[0]).replace(/,/g, '')) : 1;
      const row = {
        line: i + 1,
        raw: line,
        ticker: ticker.toUpperCase().replace(/\.(NS|BO)$/, ''),
        price: Number(String(price).replace(/,/g, '')),
        quantity: qty,
        tradeDate: date || defaultDate,
        error: '',
        warning: '',
      };
      if (price === '') row.price = NaN;
      else if (row.price === 0) {
        row.price = MIN_PRICE;
        row.warning = `Price 0 recorded as ${MIN_PRICE}`;
      }
      if (!row.ticker || row.ticker.length > 20) row.error = 'Missing ticker';
      else if (!(row.quantity > 0)) row.error = 'Quantity must be more than 0';
      else if (!(row.price > 0)) row.error = 'Price must be more than 0';
      else if (!DATE_RE.test(row.tradeDate)) row.error = 'Date must be YYYY-MM-DD';
      return row;
    });
}

export default function BulkTrades({ user, me, onAlias, myTrades, onClose }) {
  const [text, setText] = useState('');
  const [date, setDate] = useState('');
  const [market, setMarket] = useState('IN');
  const [sector, setSector] = useState(OTHER);
  const [note, setNote] = useState(
    'Old investment (average buy price) — exact buy dates are not sure.'
  );
  const [rows, setRows] = useState(null);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState(null);
  const [msg, setMsg] = useState(null);

  const currency = MARKETS.find(m => m.id === market)?.currency || 'INR';
  const already = useMemo(
    () =>
      new Set(
        (myTrades || []).map(
          t =>
            `${String(t.ticker || '')
              .toUpperCase()
              .replace(/\.(NS|BO)$/, '')}|${t.side}`
        )
      ),
    [myTrades]
  );

  const preview = async () => {
    setMsg(null);
    const parsed = parse(text, date);
    if (!parsed.length) return;
    setChecking(true);
    try {
      const symbol = t => `${t}${SUFFIX[market] || ''}`;
      const ok = parsed.filter(r => !r.error);
      const res = await callFunction('companyProfiles', {
        tickers: ok.map(r => symbol(r.ticker)),
      });
      const profiles = res.profiles || {};
      setRows(
        parsed.map(r => {
          if (r.error) return r;
          const p = profiles[symbol(r.ticker)];
          const found = !!p?.name;
          const next = {
            ...r,
            companyName: found ? p.name : r.ticker,
            sector: found ? mapSector(p) : null,
            warning: [r.warning, found ? '' : `Not on Yahoo as ${symbol(r.ticker)}, added as-is`]
              .filter(Boolean)
              .join(' · '),
          };
          // One buy per stock is enough here: stocks already in the journal are left as they are.
          if (already.has(`${r.ticker}|buy`))
            return { ...next, error: 'Already in your journal, left as is' };
          return next;
        })
      );
    } catch (e) {
      setMsg({ type: 'danger', text: `Could not check the tickers: ${e.message || e}` });
    } finally {
      setChecking(false);
    }
  };

  const good = (rows || []).filter(r => !r.error);

  const runImport = async () => {
    if (!good.length) return;
    setMsg(null);
    const alias = me || (await ensureMyAlias(user.uid));
    onAlias(alias);
    let done = 0;
    const failed = [];
    setProgress({ done, total: good.length });
    for (const r of good) {
      try {
        // Sequential on purpose: keeps writes in order and easy to resume.
        // eslint-disable-next-line no-await-in-loop
        await createTrade(user.uid, alias, {
          ticker: r.ticker,
          companyName: r.companyName.slice(0, 100),
          market,
          currency,
          side: 'buy',
          price: r.price,
          quantity: r.quantity,
          tradeDate: r.tradeDate,
          description: note,
          sector: r.sector && r.sector !== OTHER ? r.sector : sector,
          sourceUrl: '',
        });
      } catch (e) {
        failed.push(`${r.ticker} (${e.message || e})`);
      }
      done += 1;
      setProgress({ done, total: good.length });
    }
    setProgress(null);
    setRows(null);
    setText('');
    setMsg(
      failed.length
        ? { type: 'warning', text: `Added ${done - failed.length}; failed: ${failed.join(', ')}` }
        : { type: 'success', text: `Added ${done} trades to your journal as ${alias.alias}.` }
    );
  };

  return (
    <div className="ca-panel mb-3">
      <div className="d-flex justify-content-between align-items-start mb-2">
        <div>
          <strong>Bulk import trades</strong>
          <div className="small text-muted">
            One per line: <code>TICKER, quantity, price, YYYY-MM-DD</code> — or{' '}
            <code>TICKER, price</code> for 1 share. Date optional (uses the default below); no
            commas inside numbers. Your quantity stays private; others see 1 share.
          </div>
        </div>
        <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
      </div>
      <Form.Control
        as="textarea"
        rows={6}
        className="font-monospace small mb-2"
        placeholder={'RELIANCE, 44, 1224.83\nSBIN, 57, 436.55, 2019-06-14\nITC, 174.19'}
        value={text}
        onChange={e => {
          setText(e.target.value);
          setRows(null);
        }}
      />
      <div className="d-flex flex-wrap gap-2 align-items-end mb-2">
        <Form.Group>
          <Form.Label className="small mb-1">Default buy date</Form.Label>
          <Form.Control
            size="sm"
            type="date"
            value={date}
            onChange={e => {
              setDate(e.target.value);
              setRows(null);
            }}
          />
        </Form.Group>
        <Form.Group>
          <Form.Label className="small mb-1">Market</Form.Label>
          <Form.Select size="sm" value={market} onChange={e => setMarket(e.target.value)}>
            {MARKETS.filter(m => m.currency).map(m => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </Form.Select>
        </Form.Group>
        <Form.Group>
          <Form.Label className="small mb-1">Sector if unknown</Form.Label>
          <Form.Select size="sm" value={sector} onChange={e => setSector(e.target.value)}>
            {SECTORS.map(s => (
              <option key={s}>{s}</option>
            ))}
          </Form.Select>
        </Form.Group>
        <Form.Group className="flex-grow-1">
          <Form.Label className="small mb-1">Note on each trade</Form.Label>
          <Form.Control size="sm" value={note} onChange={e => setNote(e.target.value)} />
        </Form.Group>
        <Button
          size="sm"
          variant="outline-primary"
          disabled={!text.trim() || checking}
          onClick={preview}
        >
          {checking ? 'Checking…' : 'Preview'}
        </Button>
      </div>

      {rows && (
        <>
          <div className="table-responsive">
            <table className="table table-sm stk-table align-middle mb-2">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Ticker</th>
                  <th>Company</th>
                  <th className="text-end">
                    Qty <i className="bi bi-lock-fill small" title="Only you see this" />
                  </th>
                  <th className="text-end">Price</th>
                  <th>Date</th>
                  <th>Sector</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.line}>
                    <td className="text-muted small">{r.line}</td>
                    <td className="fw-semibold">{r.ticker || r.raw}</td>
                    <td className="small">{r.companyName || '—'}</td>
                    <td className="text-end">{r.quantity || '—'}</td>
                    <td className="text-end">{r.price ? r.price.toFixed(2) : '—'}</td>
                    <td className="small text-nowrap">{r.tradeDate || '—'}</td>
                    <td className="small text-nowrap">
                      {r.error ? '—' : r.sector && r.sector !== OTHER ? r.sector : sector}
                    </td>
                    <td className="small">
                      {r.error ? (
                        <span className="text-danger">{r.error}</span>
                      ) : r.warning ? (
                        <span className="text-warning-emphasis">Ready · {r.warning}</span>
                      ) : (
                        <span className="text-success">Ready</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button disabled={!good.length || !!progress} onClick={runImport}>
            {progress
              ? `Adding ${progress.done}/${progress.total}…`
              : `Add ${good.length} trade${good.length === 1 ? '' : 's'}`}
          </Button>
          {rows.length > good.length && (
            <span className="small text-muted ms-2">
              {rows.length - good.length} line(s) with a problem will be skipped.
            </span>
          )}
        </>
      )}
      {msg && <div className={`alert alert-${msg.type} py-2 mt-2 mb-0`}>{msg.text}</div>}
    </div>
  );
}

BulkTrades.propTypes = {
  user: PropTypes.object.isRequired,
  me: PropTypes.object,
  onAlias: PropTypes.func.isRequired,
  myTrades: PropTypes.array,
  onClose: PropTypes.func.isRequired,
};
