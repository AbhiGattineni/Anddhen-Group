import React, { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Button, Col, Form, Modal, Row } from 'react-bootstrap';
import { MARKETS, CURRENCIES, cleanUrl } from 'src/services/stocks/tradeJournal';
import { searchSymbols } from 'src/services/stocks/symbolSearch';
import { SECTORS, sectorOf } from 'src/services/stocks/sectors';

/**
 * "Log a trade" / "Edit trade" form, opened from Performance → My investments.
 * Every stock is discussed as 1 share, so it takes the price, not a quantity.
 */

const today = () => new Date().toISOString().slice(0, 10);

function SymbolInput({ value, onChange, onPick, placeholder, maxLength, upper, label }) {
  const [list, setList] = useState([]);
  const [openList, setOpenList] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const typed = useRef(false);

  useEffect(() => {
    const q = value.trim();
    if (!typed.current || q.length < 1) {
      setList([]);
      return undefined;
    }
    let live = true;
    setBusy(true);
    const id = setTimeout(() => {
      searchSymbols(q).then(r => {
        if (!live) return;
        setList(r);
        setActive(-1);
        setBusy(false);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [value]);

  const pick = r => {
    typed.current = false;
    setOpenList(false);
    setList([]);
    onPick(r);
  };
  const onKey = e => {
    if (!openList || !list.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(a => (a + 1) % list.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => (a <= 0 ? list.length - 1 : a - 1));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(list[active]);
    } else if (e.key === 'Escape') {
      setOpenList(false);
    }
  };

  const show = openList && value.trim() && (list.length > 0 || busy);
  return (
    <div className="tj-sym">
      <Form.Control
        value={value}
        onChange={e => {
          typed.current = true;
          setOpenList(true);
          onChange(e);
        }}
        onKeyDown={onKey}
        onFocus={() => setOpenList(true)}
        onBlur={() => setOpenList(false)}
        placeholder={placeholder}
        maxLength={maxLength}
        style={upper ? { textTransform: 'uppercase' } : undefined}
        autoComplete="off"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={Boolean(show)}
      />
      {show && (
        <ul className="tj-sym-list" role="listbox" aria-label={`${label} suggestions`}>
          {list.length === 0 ? (
            <li className="tj-sym-empty">Searching…</li>
          ) : (
            list.map((r, i) => (
              <li
                key={r.symbol}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'on' : ''}
                onMouseDown={e => {
                  e.preventDefault();
                  pick(r);
                }}
              >
                <span className="tj-sym-ticker">{r.ticker}</span>
                <span className="tj-sym-name">{r.name}</span>
                <span className="tj-sym-ex">
                  {r.exchange} · {r.currency}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

SymbolInput.propTypes = {
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  onPick: PropTypes.func.isRequired,
  placeholder: PropTypes.string,
  maxLength: PropTypes.number,
  upper: PropTypes.bool,
  label: PropTypes.string.isRequired,
};

// ---------------------------------------------------------------- trade form

const EMPTY = {
  market: 'IN',
  ticker: '',
  companyName: '',
  side: 'buy',
  price: '',
  currency: 'INR',
  quantity: '1',
  tradeDate: '',
  description: '',
  sourceUrl: '',
  sector: 'Other',
  picked: false,
};

export default function TradeForm({ show, trade, onClose, onSave }) {
  const [f, setF] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!show) return;
    setError('');
    setF(
      trade
        ? {
            market: trade.market,
            ticker: trade.ticker,
            companyName: trade.companyName || '',
            side: trade.side,
            price: String(trade.price),
            quantity: String(trade.quantity || 1),
            currency: trade.currency,
            tradeDate: trade.tradeDate,
            description: trade.description || '',
            sourceUrl: trade.sourceUrl || '',
            sector: sectorOf(trade.sector),
            picked: true, // an existing trade's stock was already chosen
          }
        : { ...EMPTY, tradeDate: today(), picked: false }
    );
  }, [show, trade]);

  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }));
  // Typing in the ticker/company box un-picks the stock until one is chosen again.
  const typeStock = k => e => setF(p => ({ ...p, [k]: e.target.value, picked: false }));
  const setMarket = e => {
    const m = MARKETS.find(x => x.id === e.target.value);
    setF(p => ({ ...p, market: m.id, currency: m.currency || p.currency }));
  };

  const pickSymbol = r =>
    setF(p => ({
      ...p,
      ticker: r.ticker,
      companyName: r.name || p.companyName,
      market: r.market,
      currency: r.currency || p.currency,
      picked: true,
    }));

  const submit = async e => {
    e.preventDefault();
    if (!f.ticker.trim() || !f.picked)
      return setError('Choose the stock from the dropdown list (type a ticker or company name).');
    if (!(Number(f.price) > 0)) return setError('Enter the price per share.');
    if (!(Number(f.quantity) > 0)) return setError('Enter the quantity (1 or more).');
    if (!/^[A-Za-z]{3,5}$/.test(f.currency.trim()))
      return setError('Enter a currency code like USD.');
    if (f.sourceUrl.trim() && !cleanUrl(f.sourceUrl))
      return setError('The source must be a web link, e.g. https://example.com/article.');
    setSaving(true);
    setError('');
    try {
      await onSave(f);
      onClose();
    } catch (err) {
      setError(
        err?.code === 'permission-denied'
          ? 'You do not have permission.'
          : err?.message || 'Could not save.'
      );
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <Modal show={show} onHide={onClose} centered size="lg">
      <Form onSubmit={submit}>
        <Modal.Header closeButton>
          <Modal.Title className="h5">{trade ? 'Edit trade' : 'Log a trade'}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <div className="tj-side-toggle mb-3" role="group" aria-label="Buy or sell">
            {['buy', 'sell'].map(s => (
              <button
                key={s}
                type="button"
                className={`btn ${f.side === s ? (s === 'buy' ? 'btn-success' : 'btn-danger') : 'btn-outline-secondary'}`}
                onClick={() => setF(p => ({ ...p, side: s }))}
              >
                {s === 'buy' ? 'Bought' : 'Sold'}
              </button>
            ))}
          </div>
          <Row className="g-3">
            <Col md={6}>
              <Form.Label className="fw-semibold">Market</Form.Label>
              <Form.Select
                value={f.market}
                onChange={setMarket}
                disabled={f.picked}
                title={f.picked ? 'Set by the stock you picked' : undefined}
              >
                {MARKETS.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </Form.Select>
            </Col>
            <Col md={3} xs={6}>
              <Form.Label className="fw-semibold">Ticker</Form.Label>
              <SymbolInput
                value={f.ticker}
                onChange={typeStock('ticker')}
                onPick={pickSymbol}
                placeholder="Search AAPL, RELIANCE…"
                maxLength={20}
                upper
                label="Ticker"
              />
              <Form.Text className={f.picked ? 'text-success' : 'text-muted'}>
                {f.picked ? (
                  <>
                    <i className="bi bi-check-circle me-1" />
                    Selected
                  </>
                ) : (
                  'Pick from the list'
                )}
              </Form.Text>
            </Col>
            <Col md={3} xs={6}>
              <Form.Label className="fw-semibold">Trade date</Form.Label>
              <Form.Control
                type="date"
                value={f.tradeDate}
                onChange={set('tradeDate')}
                max={today()}
              />
            </Col>
            <Col md={6}>
              <Form.Label className="fw-semibold">
                Company <span className="text-muted fw-normal">(or search by name)</span>
              </Form.Label>
              <SymbolInput
                value={f.companyName}
                onChange={typeStock('companyName')}
                onPick={pickSymbol}
                placeholder="Start typing — e.g. Apple, Reliance"
                maxLength={100}
                label="Company"
              />
            </Col>
            <Col md={2} xs={4}>
              <Form.Label className="fw-semibold">Currency</Form.Label>
              <Form.Control
                value={f.currency}
                onChange={set('currency')}
                disabled={f.picked && Boolean(f.currency)}
                title={f.picked ? 'Set by the stock you picked' : undefined}
                list="tj-currencies"
                maxLength={5}
                style={{ textTransform: 'uppercase' }}
              />
              <datalist id="tj-currencies">
                {CURRENCIES.map(c => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Col>
            <Col md={2} xs={4}>
              <Form.Label className="fw-semibold">Price per share</Form.Label>
              <Form.Control
                type="number"
                step="any"
                min="0"
                value={f.price}
                onChange={set('price')}
              />
            </Col>
            <Col md={2} xs={4}>
              <Form.Label className="fw-semibold">
                Quantity{' '}
                <i className="bi bi-lock-fill small text-muted" title="Only you see this" />
              </Form.Label>
              <Form.Control
                type="number"
                step="any"
                min="0"
                value={f.quantity}
                onChange={set('quantity')}
              />
            </Col>
            <Col xs={12}>
              <Form.Label className="fw-semibold">Why this trade?</Form.Label>
              <Form.Control
                as="textarea"
                rows={4}
                value={f.description}
                onChange={set('description')}
                maxLength={4000}
                placeholder="Thesis, key points, target, risks…"
              />
            </Col>
            <Col xs={12} md={6}>
              <Form.Label className="fw-semibold">Sector</Form.Label>
              <Form.Select aria-label="Sector" value={sectorOf(f.sector)} onChange={set('sector')}>
                {SECTORS.map(x => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </Form.Select>
              <Form.Text muted>Not sure? Leave it as Other.</Form.Text>
            </Col>
            <Col xs={12}>
              <Form.Label className="fw-semibold">
                Source URL <span className="text-muted fw-normal">(optional)</span>
              </Form.Label>
              <Form.Control
                type="text"
                inputMode="url"
                aria-label="Source URL"
                value={f.sourceUrl}
                onChange={set('sourceUrl')}
                maxLength={500}
                placeholder="https://… — article, filing or report you're quoting"
              />
            </Col>
          </Row>
          <div className="small text-muted mt-2">
            <i className="bi bi-lock me-1" />
            Your quantity is private — only you see it. Everyone else sees this trade as 1 share.
          </div>
          {error && <div className="alert alert-danger py-2 mt-3 mb-0">{error}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : trade ? 'Save' : 'Post trade'}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}

TradeForm.propTypes = {
  show: PropTypes.bool.isRequired,
  trade: PropTypes.object,
  onClose: PropTypes.func.isRequired,
  onSave: PropTypes.func.isRequired,
};
