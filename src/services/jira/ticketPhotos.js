/**
 * Firestore-backed photo storage for Jira board tickets.
 *
 * Photos are compressed client-side (max 1600px, JPEG/WebP ≤ 650 KB) and stored
 * under `jiraTickets/{ticketId}/photos/{photoId}` so every ticket can carry up
 * to 10 photos without requiring Firebase Storage (`firebasestorage.googleapis.com`)
 * to be enabled on the project, while keeping the main `jiraTickets/{ticketId}`
 * board document lightweight.
 */
import { addDoc, collection, deleteDoc, doc, getDocs, writeBatch } from 'firebase/firestore';
import { db } from '../connector/firebase';
import { validateTicketPhoto } from './jiraBoard';

const TICKETS = 'jiraTickets';
const PHOTOS = 'photos';
export const MAX_STORED_DATA_URL_CHARS = 850000; // safely below Firestore 1 MiB limit
const MAX_DIMENSION = 1600;

/** Read a Blob/File as a base64 data URL. */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.readAsDataURL(file);
  });
}

/** Load a data URL into an HTMLImageElement for canvas resizing. */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the selected image.'));
    img.src = src;
  });
}

/**
 * Compress/resize an image File so its data URL fits cleanly inside a Firestore
 * document (≤ 850 KB). Small PNG/GIF/WebP files that already fit are kept as-is.
 */
export async function compressTicketPhoto(file) {
  const err = validateTicketPhoto(file);
  if (err) throw new Error(err);

  const rawDataUrl = await readFileAsDataUrl(file);
  if (rawDataUrl.length <= MAX_STORED_DATA_URL_CHARS) {
    return {
      dataUrl: rawDataUrl,
      contentType: file.type || 'image/png',
      size: Number(file.size) || rawDataUrl.length,
    };
  }

  // Resize/re-encode via Canvas if running in a browser with 2D canvas support.
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error(`"${file.name || 'Photo'}" is too large after encoding. Try a smaller image.`);
  }

  const img = await loadImage(rawDataUrl);
  let width = img.naturalWidth || img.width || MAX_DIMENSION;
  let height = img.naturalHeight || img.height || MAX_DIMENSION;
  const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) {
    throw new Error(`"${file.name || 'Photo'}" is too large. Please upload a smaller image.`);
  }

  const attempts = [
    [1, 0.82],
    [1, 0.68],
    [0.75, 0.65],
    [0.55, 0.55],
  ];

  for (const [factor, quality] of attempts) {
    canvas.width = Math.max(1, Math.round(width * factor));
    canvas.height = Math.max(1, Math.round(height * factor));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/jpeg', quality);
    if (encoded.length <= MAX_STORED_DATA_URL_CHARS) {
      return {
        dataUrl: encoded,
        contentType: 'image/jpeg',
        size: Math.round((encoded.length * 3) / 4),
      };
    }
  }

  throw new Error(
    `"${file.name || 'Photo'}" is too large even after compression. Try a smaller image.`
  );
}

/** Upload one compressed photo into `jiraTickets/{ticketId}/photos` and return lightweight metadata. */
export async function uploadTicketPhotoDoc(ticketId, file, user) {
  if (!ticketId) throw new Error('Ticket id is required to save photos.');
  const { dataUrl, contentType, size } = await compressTicketPhoto(file);
  const name = String(file.name || 'photo.png').slice(0, 150) || 'photo.png';
  const uploadedAt = new Date().toISOString();
  const uploadedBy = String(user?.displayName || user?.email || user?.uid || '').slice(0, 100);

  const ref = await addDoc(collection(db, TICKETS, ticketId, PHOTOS), {
    name,
    dataUrl,
    contentType,
    size,
    uploadedAt,
    uploadedBy,
  });

  return {
    id: ref.id,
    name,
    contentType,
    size,
    uploadedAt,
  };
}

/** Load all stored photos for a ticket from `jiraTickets/{ticketId}/photos`. */
export async function listTicketPhotos(ticketId) {
  if (!ticketId) return [];
  const snap = await getDocs(collection(db, TICKETS, ticketId, PHOTOS));
  return snap.docs
    .map(d => {
      const data = d.data() || {};
      return {
        id: d.id,
        name: data.name || 'Photo',
        url: data.dataUrl || '',
        contentType: data.contentType || 'image/jpeg',
        size: Number(data.size) || 0,
        uploadedAt: data.uploadedAt || '',
      };
    })
    .sort((a, b) => String(a.uploadedAt).localeCompare(String(b.uploadedAt)));
}

/** Delete one stored photo document from `jiraTickets/{ticketId}/photos`. */
export async function deleteTicketPhotoDoc(ticketId, photoId) {
  if (!ticketId || !photoId) return;
  try {
    await deleteDoc(doc(db, TICKETS, ticketId, PHOTOS, photoId));
  } catch (err) {
    console.warn('Could not delete ticket photo doc:', err);
  }
}

/** Delete all stored photo documents under `jiraTickets/{ticketId}/photos`. */
export async function deleteAllTicketPhotos(ticketId) {
  if (!ticketId) return;
  const snap = await getDocs(collection(db, TICKETS, ticketId, PHOTOS));
  if (snap.empty) return;
  const refs = snap.docs.map(d => d.ref);
  for (let i = 0; i < refs.length; i += 450) {
    const batch = writeBatch(db);
    refs.slice(i, i + 450).forEach(r => batch.delete(r));
    await batch.commit();
  }
}
