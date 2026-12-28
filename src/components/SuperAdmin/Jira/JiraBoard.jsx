import React, { useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Dropdown, Modal } from 'react-bootstrap';
import { useAuth } from 'src/hooks/useAuth';
import { listUsersWithRoles, ROLES } from 'src/services/roles/roles';
import { canAccessCard } from 'src/services/roles/cards';
import {
  STAGES,
  TYPES,
  PRIORITIES,
  subscribeTickets,
  subscribeProducts,
  createTicket,
  updateTicket,
  dueState,
  dueAtForDate,
  formatDeadline,
  formatHours,
  deleteTicket,
} from 'src/services/jira/jiraBoard';
import {
  uploadTicketPhotoDoc,
  listTicketPhotos,
  deleteTicketPhotoDoc,
  deleteAllTicketPhotos,
} from 'src/services/jira/ticketPhotos';
import Avatar from './JiraAvatar';
import TicketActivity from './TicketActivity';
import TicketPhotos from './TicketPhotos';
import './JiraBoard.css';

const UNASSIGNED = '__unassigned__';

/** Local 'YYYY-MM-DD' for today. */
const todayStr = () => {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const EMPTY_FORM = {
  title: '',
  description: '',
  type: 'task',
  priority: 'medium',
  status: 'todo',
  assigneeUid: '',
  product: '',
  estimate: '',
  estimateUnit: 'hours',
  deadline: '',
};

/** Stored hours → the editor's number + unit (whole days shown as days). */
const estimateFields = hours => {
  const h = Number(hours);
  if (!(h > 0)) return { estimate: '', estimateUnit: 'hours' };
  return h % 24 === 0
    ? { estimate: String(h / 24), estimateUnit: 'days' }
    : { estimate: String(h), estimateUnit: 'hours' };
};

function TicketModal({ show, ticket, people, products, user, onClose, onSave, onDelete }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [existingPhotos, setExistingPhotos] = useState([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const [removedPhotos, setRemovedPhotos] = useState([]);
  const previewUrlsRef = useRef(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const revokeAllPreviews = () => {
    if (typeof URL.revokeObjectURL !== 'function') return;
    previewUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
    previewUrlsRef.current.clear();
  };

  useEffect(() => {
    if (!show) {
      revokeAllPreviews();
      return undefined;
    }
    let alive = true;
    setError('');
    revokeAllPreviews();
    setPendingPhotos([]);
    setRemovedPhotos([]);
    setForm(
      ticket
        ? {
            title: ticket.title || '',
            description: ticket.description || '',
            type: ticket.type || 'task',
            priority: ticket.priority || 'medium',
            status: ticket.status || 'todo',
            assigneeUid: ticket.assigneeUid || '',
            product: ticket.product || '',
            ...estimateFields(ticket.estimateHours),
            deadline: ticket.deadline || '',
          }
        : EMPTY_FORM
    );

    if (ticket?.id) {
      const inline = Array.isArray(ticket.attachments)
        ? ticket.attachments.filter(a => a && a.url)
        : [];
      setExistingPhotos(inline);
      const hasMeta = Array.isArray(ticket.attachments) && ticket.attachments.length > 0;
      if (hasMeta) {
        setLoadingPhotos(true);
        listTicketPhotos(ticket.id)
          .then(loaded => {
            if (!alive) return;
            const byId = new Map(loaded.map(p => [p.id, p]));
            const merged = [...loaded, ...inline.filter(a => a.id && !byId.has(a.id))];
            setExistingPhotos(merged);
          })
          .catch(err => console.warn('Could not load ticket photos:', err))
          .finally(() => {
            if (alive) setLoadingPhotos(false);
          });
      } else {
        setLoadingPhotos(false);
      }
    } else {
      setExistingPhotos([]);
      setLoadingPhotos(false);
    }

    return () => {
      alive = false;
    };
  }, [show, ticket]);

  useEffect(() => () => revokeAllPreviews(), []);

  const set = field => e => setForm(f => ({ ...f, [field]: e.target.value }));

  const addPhotoFiles = files => {
    const staged = files.map(file => {
      const previewUrl = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
      if (previewUrl) previewUrlsRef.current.add(previewUrl);
      return {
        id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name || 'photo.png',
        previewUrl,
        file,
      };
    });
    setPendingPhotos(prev => [...prev, ...staged]);
  };

  const removeExistingPhoto = att => {
    setExistingPhotos(prev => prev.filter(item => item !== att));
    setRemovedPhotos(prev => [...prev, att]);
  };

  const removePendingPhoto = id => {
    setPendingPhotos(prev => {
      const target = prev.find(p => p.id === id);
      if (target?.previewUrl) {
        if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(target.previewUrl);
        previewUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter(p => p.id !== id);
    });
  };

  const submit = async e => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError('Give the ticket a summary.');
      return;
    }
    // Required for new tickets; older ones (and Contact-page reports) may
    // still be without one until someone sets it.
    const est = Number(form.estimate);
    if ((!ticket || form.estimate !== '') && !(est > 0)) {
      setError('Enter the time required to complete this ticket.');
      return;
    }
    // The deadline drives the overdue alert: required on new tickets, and a
    // new ticket can't start out already late.
    if (!ticket && !form.deadline) {
      setError('Pick a deadline date.');
      return;
    }
    if (!ticket && form.deadline < todayStr()) {
      setError('The deadline can’t be in the past.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        ...form,
        existingPhotos,
        pendingFiles: pendingPhotos.map(p => p.file),
        removedPhotos,
      });
      onClose();
    } catch (err) {
      setError(err?.message || 'Could not save the ticket.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete ${ticket.key}? This cannot be undone.`)) return;
    setSaving(true);
    try {
      await onDelete();
      onClose();
    } catch (err) {
      setError(err?.message || 'Could not delete the ticket.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal show={show} onHide={onClose} centered size="lg">
      <form onSubmit={submit}>
        <Modal.Header closeButton>
          <Modal.Title className="h5">
            {ticket ? (
              <span>
                <span className="text-muted me-2">{ticket.key}</span>Edit ticket
              </span>
            ) : (
              'Create ticket'
            )}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <div className="mb-3">
            <label className="form-label fw-semibold" htmlFor="jira-title">
              Summary
            </label>
            <input
              id="jira-title"
              className="form-control"
              value={form.title}
              onChange={set('title')}
              maxLength={200}
              autoFocus
            />
          </div>
          <div className="mb-3">
            <label className="form-label fw-semibold" htmlFor="jira-desc">
              Description
            </label>
            <textarea
              id="jira-desc"
              className="form-control"
              rows={4}
              value={form.description}
              onChange={set('description')}
              maxLength={5000}
            />
          </div>
          <div className="row g-3">
            <div className="col-sm-6">
              <label className="form-label fw-semibold" htmlFor="jira-assignee">
                Assignee
              </label>
              <select
                id="jira-assignee"
                className="form-select"
                value={form.assigneeUid}
                onChange={set('assigneeUid')}
              >
                <option value="">Unassigned</option>
                {people.map(p => (
                  <option key={p.uid} value={p.uid}>
                    {p.name}
                  </option>
                ))}
                {ticket?.assigneeUid && !people.some(p => p.uid === ticket.assigneeUid) && (
                  <option value={ticket.assigneeUid}>
                    {ticket.assigneeName || 'Unknown'} (no Jira access)
                  </option>
                )}
              </select>
            </div>
            <div className="col-sm-6">
              <label className="form-label fw-semibold" htmlFor="jira-status">
                Stage
              </label>
              <select
                id="jira-status"
                className="form-select"
                value={form.status}
                onChange={set('status')}
              >
                {STAGES.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-sm-6">
              <label className="form-label fw-semibold" htmlFor="jira-type">
                Type
              </label>
              <select
                id="jira-type"
                className="form-select"
                value={form.type}
                onChange={set('type')}
              >
                {Object.entries(TYPES).map(([id, t]) => (
                  <option key={id} value={id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-sm-6">
              <label className="form-label fw-semibold" htmlFor="jira-estimate">
                Time required{!ticket && <span className="text-danger"> *</span>}
              </label>
              <div className="input-group">
                <input
                  id="jira-estimate"
                  type="number"
                  min="0.5"
                  step="0.5"
                  className="form-control"
                  value={form.estimate}
                  onChange={set('estimate')}
                  placeholder={ticket ? 'Not set' : 'e.g. 4'}
                />
                <select
                  className="form-select"
                  style={{ maxWidth: 110 }}
                  value={form.estimateUnit}
                  onChange={set('estimateUnit')}
                  aria-label="Time unit"
                >
                  <option value="hours">hours</option>
                  <option value="days">days</option>
                </select>
              </div>
              <div className="form-text">Effort estimate — the deadline date drives alerts.</div>
            </div>
            <div className="col-sm-6">
              <label className="form-label fw-semibold" htmlFor="jira-deadline">
                Deadline{!ticket && <span className="text-danger"> *</span>}
              </label>
              <input
                id="jira-deadline"
                type="date"
                className="form-control"
                value={form.deadline}
                min={ticket ? undefined : todayStr()}
                onChange={set('deadline')}
              />
              <div className="form-text">
                {ticket && !ticket.deadline && ticket.dueAt
                  ? `Currently due ${ticket.dueAt.toDate().toLocaleString()} (from time required). Set a date to replace it.`
                  : 'Amber within 24h of the end of this day, red once it passes — unless Done.'}
              </div>
            </div>
            <div className="col-sm-6">
              <label className="form-label fw-semibold" htmlFor="jira-priority">
                Priority
              </label>
              <select
                id="jira-priority"
                className="form-select"
                value={form.priority}
                onChange={set('priority')}
              >
                {Object.entries(PRIORITIES).map(([id, p]) => (
                  <option key={id} value={id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-3">
            <label className="form-label fw-semibold" htmlFor="jira-product">
              Product / Client
            </label>
            <select
              id="jira-product"
              className="form-select"
              value={form.product}
              onChange={set('product')}
            >
              <option value="">None (internal)</option>
              {products.map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          {loadingPhotos && <div className="text-muted small mt-3">Loading attached photos…</div>}
          <TicketPhotos
            existing={existingPhotos}
            pending={pendingPhotos}
            disabled={saving || loadingPhotos}
            onAddFiles={addPhotoFiles}
            onRemoveExisting={removeExistingPhoto}
            onRemovePending={removePendingPhoto}
          />
          {ticket?.source === 'contact' && ticket.contact && (
            <div className="jira-contact mt-3">
              <div className="fw-semibold mb-1">
                <i className="bi bi-envelope-paper me-1" />
                Reported via the Contact page
              </div>
              <div>{ticket.contact.name}</div>
              {ticket.contact.company && <div>{ticket.contact.company}</div>}
              {ticket.contact.email && (
                <div>
                  <a
                    href={`mailto:${ticket.contact.email}?subject=${encodeURIComponent(`${ticket.key}: ${ticket.title}`)}`}
                  >
                    {ticket.contact.email}
                  </a>
                </div>
              )}
              {ticket.contact.phone && (
                <div>
                  <a href={`tel:${ticket.contact.phone}`}>{ticket.contact.phone}</a>
                </div>
              )}
            </div>
          )}
          {ticket && ticket.source !== 'contact' && (
            <p className="text-muted small mt-3 mb-0">
              Reported by {ticket.reporterName || 'unknown'}
            </p>
          )}
          {error && <div className="alert alert-danger mt-3 mb-0 py-2">{error}</div>}
          {ticket && <TicketActivity ticket={ticket} user={user} />}
        </Modal.Body>
        <Modal.Footer className="justify-content-between">
          <div>
            {ticket && (
              <button
                type="button"
                className="btn btn-outline-danger"
                onClick={remove}
                disabled={saving}
              >
                Delete
              </button>
            )}
          </div>
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-light" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : ticket ? 'Save' : 'Create'}
            </button>
          </div>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

TicketModal.propTypes = {
  show: PropTypes.bool.isRequired,
  ticket: PropTypes.object,
  people: PropTypes.array.isRequired,
  products: PropTypes.array.isRequired,
  user: PropTypes.object,
  onClose: PropTypes.func.isRequired,
  onSave: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
};

/** Click the avatar on a card to reassign it without opening the editor. */
function AssigneePicker({ ticket, people, onAssign }) {
  const stop = e => e.stopPropagation();
  return (
    // Keep clicks/keys inside the picker from opening the ticket editor.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <span onClick={stop} onKeyDown={stop}>
      <Dropdown align="end">
        <Dropdown.Toggle
          as="button"
          type="button"
          className="jira-assign-toggle"
          title={ticket.assigneeName ? `Assigned to ${ticket.assigneeName}` : 'Assign'}
          aria-label={
            ticket.assigneeName ? `Assigned to ${ticket.assigneeName}. Change` : 'Assign ticket'
          }
        >
          <Avatar name={ticket.assigneeName} seed={ticket.assigneeUid} size={24} />
        </Dropdown.Toggle>
        <Dropdown.Menu className="jira-assign-menu" popperConfig={{ strategy: 'fixed' }}>
          <Dropdown.Header>Assign to</Dropdown.Header>
          <Dropdown.Item active={!ticket.assigneeUid} onClick={() => onAssign(ticket, null)}>
            <Avatar size={22} /> <span className="ms-2">Unassigned</span>
          </Dropdown.Item>
          {people.map(p => (
            <Dropdown.Item
              key={p.uid}
              active={ticket.assigneeUid === p.uid}
              onClick={() => onAssign(ticket, p)}
            >
              <Avatar name={p.name} seed={p.uid} size={22} />
              <span className="ms-2">{p.name}</span>
            </Dropdown.Item>
          ))}
          {people.length === 0 && (
            <Dropdown.ItemText className="text-muted small">
              Nobody has Jira access yet.
            </Dropdown.ItemText>
          )}
        </Dropdown.Menu>
      </Dropdown>
    </span>
  );
}

AssigneePicker.propTypes = {
  ticket: PropTypes.object.isRequired,
  people: PropTypes.array.isRequired,
  onAssign: PropTypes.func.isRequired,
};

function TicketCard({ ticket, people, now, onOpen, onDragStart, onAssign }) {
  const type = TYPES[ticket.type] || TYPES.task;
  const priority = PRIORITIES[ticket.priority] || PRIORITIES.medium;
  const due = dueState(ticket, now);
  return (
    <div
      className={`jira-card${due && due.state !== 'ok' ? ` jira-${due.state}` : ''}`}
      draggable
      onDragStart={e => onDragStart(e, ticket)}
      onClick={() => onOpen(ticket)}
      onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onOpen(ticket)}
      role="button"
      tabIndex={0}
    >
      <div className="jira-card-title">{ticket.title}</div>
      {due && (
        <div
          className={`jira-due jira-due-${due.state}`}
          title={[
            ticket.deadline
              ? `Deadline ${formatDeadline(ticket.deadline)}`
              : `Due ${ticket.dueAt.toDate().toLocaleString()}`,
            ticket.estimateHours && `time required ${formatHours(ticket.estimateHours)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          <i className={`bi ${due.state === 'overdue' ? 'bi-alarm-fill' : 'bi-clock'} me-1`} />
          {due.label}
        </div>
      )}
      {ticket.product && (
        <div className="mb-2">
          <span className="jira-product" title="Product / client">
            {ticket.product}
          </span>
          {ticket.source === 'contact' && (
            <i className="bi bi-envelope-paper ms-2 text-muted" title="Reported by a customer" />
          )}
        </div>
      )}
      <div className="jira-card-meta">
        <span className="d-flex align-items-center gap-2">
          <i className={`bi ${type.icon}`} style={{ color: type.color }} title={type.label} />
          <span className={`jira-card-key${ticket.status === 'done' ? ' done' : ''}`}>
            {ticket.key}
          </span>
        </span>
        <span className="d-flex align-items-center gap-2">
          {Array.isArray(ticket.attachments) && ticket.attachments.length > 0 && (
            <span
              className="jira-card-photos"
              title={`${ticket.attachments.length} photo${ticket.attachments.length === 1 ? '' : 's'} attached`}
            >
              <i className="bi bi-image" />
              {ticket.attachments.length}
            </span>
          )}
          <i
            className={`bi ${priority.icon}`}
            style={{ color: priority.color }}
            title={`${priority.label} priority`}
          />
          <AssigneePicker ticket={ticket} people={people} onAssign={onAssign} />
        </span>
      </div>
    </div>
  );
}

TicketCard.propTypes = {
  ticket: PropTypes.object.isRequired,
  people: PropTypes.array.isRequired,
  now: PropTypes.number.isRequired,
  onOpen: PropTypes.func.isRequired,
  onDragStart: PropTypes.func.isRequired,
  onAssign: PropTypes.func.isRequired,
};

const byPriorityThenNewest = (a, b) =>
  (PRIORITIES[a.priority]?.rank ?? 2) - (PRIORITIES[b.priority]?.rank ?? 2) ||
  (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);

export default function JiraBoard() {
  const { user } = useAuth();
  const [tickets, setTickets] = useState([]);
  // Re-evaluate due/overdue highlighting every minute.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => clearInterval(id);
  }, []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState([]);
  const [productFilter, setProductFilter] = useState('');
  const [productDocs, setProductDocs] = useState([]);
  const [modal, setModal] = useState({ show: false, ticket: null });
  const [dragOver, setDragOver] = useState(null);

  useEffect(
    () =>
      subscribeTickets(
        list => {
          setTickets(list);
          setLoading(false);
        },
        err => {
          setError(err);
          setLoading(false);
        }
      ),
    []
  );

  useEffect(() => subscribeProducts(setProductDocs), []);

  // Product names for the filter and editor: managed products plus any still
  // used by tickets (renamed or deleted products stay readable).
  const productNames = useMemo(() => {
    const names = new Set(productDocs.map(p => p.name).filter(Boolean));
    tickets.forEach(t => t.product && names.add(t.product));
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [productDocs, tickets]);

  useEffect(() => {
    listUsersWithRoles()
      .then(setUsers)
      .catch(err => console.error('Could not load people for the Jira board:', err));
  }, []);

  // Everyone who can be assigned work: whoever can open this board — admins and
  // above, plus employees granted the Jira card under Roles & Access.
  const people = useMemo(
    () =>
      users
        .filter(u => (u.role || ROLES.USER) !== ROLES.USER)
        .filter(u => canAccessCard(u.role, u.cardAccess, 'jira'))
        .map(u => ({ uid: u.id, name: u.full_name || u.email_id || u.id }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [users]
  );

  // Avatars in the filter bar: people who hold tickets first, then everyone else.
  const filterPeople = useMemo(() => {
    const counts = {};
    tickets.forEach(t => {
      const k = t.assigneeUid || UNASSIGNED;
      counts[k] = (counts[k] || 0) + 1;
    });
    const list = people.map(p => ({ ...p, count: counts[p.uid] || 0 }));
    // Keep assignees who have tickets but are no longer employees.
    tickets.forEach(t => {
      if (t.assigneeUid && !list.some(p => p.uid === t.assigneeUid)) {
        list.push({ uid: t.assigneeUid, name: t.assigneeName, count: counts[t.assigneeUid] });
      }
    });
    return list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [people, tickets]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter(t => {
      if (assigneeFilter.length && !assigneeFilter.includes(t.assigneeUid || UNASSIGNED)) {
        return false;
      }
      if (productFilter && (t.product || '') !== productFilter) return false;
      if (!q) return true;
      return (
        (t.title || '').toLowerCase().includes(q) ||
        (t.product || '').toLowerCase().includes(q) ||
        (t.key || '').toLowerCase().includes(q) ||
        (t.assigneeName || '').toLowerCase().includes(q)
      );
    });
  }, [tickets, search, assigneeFilter, productFilter]);

  const columns = useMemo(
    () =>
      STAGES.map(stage => ({
        ...stage,
        tickets: visible.filter(t => (t.status || 'todo') === stage.id).sort(byPriorityThenNewest),
      })),
    [visible]
  );

  const toggleAssignee = uid =>
    setAssigneeFilter(f => (f.includes(uid) ? f.filter(x => x !== uid) : [...f, uid]));

  const nameFor = uid => people.find(p => p.uid === uid)?.name || '';

  const save = async form => {
    const fields = {
      title: form.title.trim(),
      description: form.description.trim(),
      type: form.type,
      priority: form.priority,
      status: form.status,
      product: form.product,
      assigneeUid: form.assigneeUid || '',
      assigneeName: form.assigneeUid
        ? nameFor(form.assigneeUid) || modal.ticket?.assigneeName || ''
        : '',
    };
    const est = Number(form.estimate);
    if (est > 0) fields.estimateHours = form.estimateUnit === 'days' ? est * 24 : est;
    // The deadline date is what alerts run on. Tickets from before it existed
    // keep their creation + estimate deadline until someone picks a date.
    if (form.deadline) {
      fields.deadline = form.deadline;
      fields.dueAt = dueAtForDate(form.deadline);
    }

    const pendingFiles = Array.isArray(form.pendingFiles) ? form.pendingFiles : [];
    const existingPhotos = Array.isArray(form.existingPhotos) ? form.existingPhotos : [];
    const removedPhotos = Array.isArray(form.removedPhotos) ? form.removedPhotos : [];
    const toMeta = a => ({
      id: a.id,
      name: a.name || 'Photo',
      contentType: a.contentType || 'image/jpeg',
      size: Number(a.size) || 0,
      uploadedAt: a.uploadedAt || '',
    });

    if (modal.ticket) {
      const uploaded = [];
      try {
        for (const file of pendingFiles) {
          uploaded.push(await uploadTicketPhotoDoc(modal.ticket.id, file, user));
        }
        const nextAttachments = [...existingPhotos.map(toMeta), ...uploaded];
        if (
          nextAttachments.length > 0 ||
          (Array.isArray(modal.ticket.attachments) && modal.ticket.attachments.length > 0)
        ) {
          fields.attachments = nextAttachments;
        }
        // Diff against the live ticket, not the copy the editor opened with, so
        // a change someone else made meanwhile isn't logged as ours.
        const before = tickets.find(t => t.id === modal.ticket.id) || modal.ticket;
        await updateTicket(modal.ticket.id, fields, before, user);
      } catch (err) {
        if (uploaded.length) {
          await Promise.all(uploaded.map(a => deleteTicketPhotoDoc(modal.ticket.id, a.id)));
        }
        throw err;
      }

      if (removedPhotos.length) {
        await Promise.all(removedPhotos.map(a => deleteTicketPhotoDoc(modal.ticket.id, a?.id)));
      }
    } else {
      const newId = await createTicket({
        ...fields,
        reporterUid: user?.uid || '',
        reporterName: user?.displayName || user?.email || '',
      });
      if (pendingFiles.length) {
        const uploaded = [];
        try {
          for (const file of pendingFiles) {
            uploaded.push(await uploadTicketPhotoDoc(newId, file, user));
          }
          await updateTicket(newId, { attachments: uploaded });
        } catch (err) {
          if (uploaded.length) {
            await Promise.all(uploaded.map(a => deleteTicketPhotoDoc(newId, a.id)));
          }
          throw err;
        }
      }
    }
  };

  const assign = async (ticket, person) => {
    const fields = { assigneeUid: person?.uid || '', assigneeName: person?.name || '' };
    if (ticket.assigneeUid === fields.assigneeUid) return;
    // Optimistic; the live listener confirms (or reverts) it.
    setTickets(list => list.map(t => (t.id === ticket.id ? { ...t, ...fields } : t)));
    try {
      await updateTicket(ticket.id, fields, ticket, user);
    } catch (err) {
      setError(err?.message || 'Could not assign the ticket.');
      setTickets(list =>
        list.map(t =>
          t.id === ticket.id
            ? { ...t, assigneeUid: ticket.assigneeUid, assigneeName: ticket.assigneeName }
            : t
        )
      );
    }
  };

  const onDragStart = (e, ticket) => {
    e.dataTransfer.setData('text/plain', ticket.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const onDrop = async (e, stageId) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData('text/plain');
    const ticket = tickets.find(t => t.id === id);
    if (!ticket || ticket.status === stageId) return;
    // Optimistic move; the live listener confirms (or reverts) it.
    setTickets(list => list.map(t => (t.id === id ? { ...t, status: stageId } : t)));
    try {
      await updateTicket(id, { status: stageId }, ticket, user);
    } catch (err) {
      setError(err?.message || 'Could not move the ticket.');
      setTickets(list => list.map(t => (t.id === id ? { ...t, status: ticket.status } : t)));
    }
  };

  const filtersOn = search.trim() || assigneeFilter.length || productFilter;

  return (
    <div className="jira-wrap">
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-3">
        <div>
          <h2 className="jira-title h3">Jira Board</h2>
          <p className="jira-subtitle mb-0">
            Drag tickets between stages, or click one to edit it.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setModal({ show: true, ticket: null })}
        >
          <i className="bi bi-plus-lg me-1" />
          Create
        </button>
      </div>

      <div className="jira-toolbar">
        <div className="jira-search">
          <i className="bi bi-search" />
          <input
            type="search"
            className="form-control"
            placeholder="Search this board"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        {productNames.length > 0 && (
          <select
            className="form-select jira-product-filter"
            value={productFilter}
            onChange={e => setProductFilter(e.target.value)}
            aria-label="Filter by product"
          >
            <option value="">All products</option>
            {productNames.map(n => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        )}
        <div className="jira-people">
          {filterPeople.map(p => (
            <button
              key={p.uid}
              type="button"
              className={`jira-person${assigneeFilter.includes(p.uid) ? ' active' : ''}`}
              onClick={() => toggleAssignee(p.uid)}
              title={`${p.name} · ${p.count} ticket${p.count === 1 ? '' : 's'}`}
            >
              <Avatar name={p.name} seed={p.uid} size={32} title={p.name} />
            </button>
          ))}
          <button
            type="button"
            className={`jira-person${assigneeFilter.includes(UNASSIGNED) ? ' active' : ''}`}
            onClick={() => toggleAssignee(UNASSIGNED)}
            title="Unassigned"
          >
            <Avatar size={32} title="Unassigned" />
          </button>
        </div>
        {user && (
          <button
            type="button"
            className={`btn btn-sm ${
              assigneeFilter.length === 1 && assigneeFilter[0] === user.uid
                ? 'btn-primary'
                : 'btn-outline-secondary'
            }`}
            onClick={() =>
              setAssigneeFilter(f => (f.length === 1 && f[0] === user.uid ? [] : [user.uid]))
            }
          >
            Only my issues
          </button>
        )}
        {filtersOn ? (
          <button
            type="button"
            className="btn btn-sm btn-link"
            onClick={() => {
              setSearch('');
              setAssigneeFilter([]);
              setProductFilter('');
            }}
          >
            Clear filters
          </button>
        ) : null}
      </div>

      {error && <div className="alert alert-danger py-2">{String(error)}</div>}

      {loading ? (
        <div className="text-center text-muted py-5">Loading board…</div>
      ) : (
        <div className="jira-board">
          {columns.map(col => (
            <div
              key={col.id}
              className={`jira-column${dragOver === col.id ? ' drag-over' : ''}`}
              onDragOver={e => {
                e.preventDefault();
                if (dragOver !== col.id) setDragOver(col.id);
              }}
              onDragLeave={e => {
                if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(null);
              }}
              onDrop={e => onDrop(e, col.id)}
            >
              <div className="jira-column-head">
                <span>{col.label}</span>
                <span className="jira-count">{col.tickets.length}</span>
              </div>
              <div className="jira-column-body">
                {col.tickets.map(t => (
                  <TicketCard
                    key={t.id}
                    ticket={t}
                    people={people}
                    now={now}
                    onAssign={assign}
                    onOpen={ticket => setModal({ show: true, ticket })}
                    onDragStart={onDragStart}
                  />
                ))}
                {col.tickets.length === 0 && <div className="jira-empty">No tickets</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      <TicketModal
        show={modal.show}
        ticket={modal.ticket}
        people={people}
        products={productNames}
        user={user}
        onClose={() => setModal({ show: false, ticket: null })}
        onSave={save}
        onDelete={async () => {
          await deleteAllTicketPhotos(modal.ticket.id);
          await deleteTicket(modal.ticket.id, modal.ticket.attachments);
        }}
      />
    </div>
  );
}
