import type { Session } from '@supabase/supabase-js';
import type { MdDialog } from '@material/web/dialog/dialog.js';
import type { MdOutlinedTextField } from '@material/web/textfield/outlined-text-field.js';
import { supabase } from '../lib/supabase';
import { formatDateTime, nextMondayEvening, toDateTimeLocal } from '../lib/format';
import { $, resizeImage, showSnackbar } from '../lib/ui';
import type { AdminGuess, Round } from '../lib/types';

type Button = HTMLElement & { disabled: boolean };

// ---------- Elements ----------
const views = {
  loading: $('#view-loading'),
  login: $<HTMLFormElement>('#login-form'),
  denied: $('#view-denied'),
  dashboard: $('#view-dashboard'),
};

const loginEmail = $<MdOutlinedTextField>('#login-email');
const loginMsg = $('#login-msg');
const createForm = $<HTMLFormElement>('#create-form');
const createMsg = $('#create-msg');
const createSubmit = $<Button>('#create-submit');
const photoInput = $<HTMLInputElement>('#photo-input');
const photoPreview = $<HTMLImageElement>('#photo-preview');
const closesAtField = $<MdOutlinedTextField>('#closes-at');
const guessRows = $('#guess-rows');
const winnerBox = $('#winner-box');
const btnClose = $<Button>('#btn-close');
const btnReveal = $<Button>('#btn-reveal');
const btnEdit = $<Button>('#btn-edit');
const editForm = $<HTMLFormElement>('#edit-form');
const editTitle = $<MdOutlinedTextField>('#edit-title');
const editPrize = $<MdOutlinedTextField>('#edit-prize');
const editAnswer = $<MdOutlinedTextField>('#edit-answer');
const editCloses = $<MdOutlinedTextField>('#edit-closes');
const editPhoto = $<HTMLInputElement>('#edit-photo');
const editSubmit = $<Button>('#edit-submit');
const editMsg = $('#edit-msg');

const confirmDialog = $<MdDialog>('#confirm-dialog');

// ---------- State ----------
let current: Round | null = null;
let guesses: AdminGuess[] = [];
let currentAnswer: number | null = null;
let routedUserId: string | null | undefined;

function show(view: keyof typeof views): void {
  for (const [name, el] of Object.entries(views)) el.hidden = name !== view;
}

// ---------- Auth routing ----------
async function route(session: Session | null): Promise<void> {
  const userId = session?.user.id ?? null;
  if (userId === routedUserId) return; // ignore token refreshes
  routedUserId = userId;

  if (!session) {
    show('login');
    return;
  }

  const { data: isAdmin, error } = await supabase.rpc('is_admin');
  if (error || !isAdmin) {
    $('#denied-email').textContent = session.user.email ?? '';
    show('denied');
    return;
  }

  $('#admin-email').textContent = session.user.email ?? '';
  show('dashboard');
  await loadDashboard();
}

// onAuthStateChange fires INITIAL_SESSION on load, then SIGNED_IN /
// SIGNED_OUT later. Supabase advises against awaiting other Supabase
// calls inside the callback, so defer the work with setTimeout.
supabase.auth.onAuthStateChange((_event, session) => {
  window.setTimeout(() => void route(session), 0);
});

views.login.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginMsg.textContent = 'Sending…';
  const { error } = await supabase.auth.signInWithOtp({
    email: loginEmail.value.trim(),
    options: {
      shouldCreateUser: false, // never create accounts from this form
      emailRedirectTo: `${location.origin}/admin`,
    },
  });
  loginMsg.textContent = error
    ? `Could not send the link: ${error.message}`
    : 'Check your inbox for the sign-in link. You can close this tab.';
});

const signOut = () => void supabase.auth.signOut();
$('#signout').addEventListener('click', signOut);
$('#denied-signout').addEventListener('click', signOut);

// ---------- Confirm dialog ----------
function confirmAction(headline: string, body: string, action: string): Promise<boolean> {
  $('#confirm-headline').textContent = headline;
  $('#confirm-body').textContent = body;
  $('#confirm-ok').textContent = action;
  confirmDialog.returnValue = '';
  confirmDialog.show();
  return new Promise((resolve) => {
    confirmDialog.addEventListener('closed', () => resolve(confirmDialog.returnValue === 'ok'), { once: true });
  });
}

// ---------- Dashboard ----------
async function loadDashboard(): Promise<void> {
  const { data, error } = await supabase
    .from('rounds')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    showSnackbar(`Could not load rounds: ${error.message}`);
    return;
  }

  current = data as Round | null;
  $('#current-empty').hidden = current !== null;
  $('#current-body').hidden = current === null;
  if (!current) return;

  const [secretRes, guessesRes] = await Promise.all([
    supabase.from('round_secrets').select('answer').eq('round_id', current.id).maybeSingle(),
    supabase
      .from('guesses')
      .select('id, number, first_name, email, created_at')
      .eq('round_id', current.id)
      .order('number'),
  ]);

  guesses = (guessesRes.data ?? []) as AdminGuess[];

  const photo = $<HTMLImageElement>('#cur-photo');
  photo.hidden = !current.photo_url;
  if (current.photo_url) photo.src = current.photo_url;

  $('#cur-title').textContent = current.title;
  $('#cur-prize').textContent = current.prize;
  $('#cur-closes').textContent = formatDateTime(current.closes_at);
  $('#cur-status').textContent = current.status;
  currentAnswer = secretRes.data?.answer ?? null;
  $('#cur-answer').textContent = String(currentAnswer ?? 'not set');
  $('#cur-entries').textContent = `${guesses.length} of 100`;

  btnClose.disabled = current.status !== 'open';
  // A different round than the one being edited: drop the open form.
  if (editForm.dataset.roundId !== String(current.id)) editForm.hidden = true;
  btnReveal.disabled = current.status === 'revealed';

  renderWinner();
  renderGuesses();
}

function renderWinner(): void {
  winnerBox.replaceChildren();
  if (!current || current.status !== 'revealed') {
    winnerBox.hidden = true;
    return;
  }
  const winner = guesses.find((g) => g.id === current!.winner_guess_id);
  const p = document.createElement('p');

  if (!winner) {
    p.textContent = `Count was ${current.revealed_count}. Nobody guessed: no winner this week.`;
    winnerBox.append(p);
  } else {
    p.textContent = `Count was ${current.revealed_count}. Winner: ${winner.first_name} with #${winner.number} (${winner.email}).`;
    const mail = document.createElement('a');
    mail.href = `mailto:${encodeURIComponent(winner.email)}?subject=${encodeURIComponent('You won Guess how many!')}`;
    mail.textContent = 'Email the winner';
    winnerBox.append(p, mail);
  }
  winnerBox.hidden = false;
}

function renderGuesses(): void {
  guessRows.replaceChildren(
    ...guesses.map((g) => {
      const tr = document.createElement('tr');
      for (const value of [
        String(g.number),
        g.first_name,
        g.email,
        new Date(g.created_at).toLocaleString('en-CA'),
      ]) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }

      const actions = document.createElement('td');
      const remove = document.createElement('md-icon-button');
      remove.setAttribute('aria-label', `Remove #${g.number} (${g.first_name})`);
      remove.innerHTML = '<md-icon>delete</md-icon>';
      remove.addEventListener('click', () => void removeGuess(g));
      actions.append(remove);
      tr.append(actions);
      return tr;
    }),
  );
}

async function removeGuess(g: AdminGuess): Promise<void> {
  const ok = await confirmAction(
    `Remove #${g.number}?`,
    `This frees #${g.number} (${g.first_name}) for someone else. It can't be undone.`,
    'Remove',
  );
  if (!ok) return;
  const { error } = await supabase.from('guesses').delete().eq('id', g.id);
  showSnackbar(error ? `Could not remove: ${error.message}` : `Removed #${g.number}`);
  await loadDashboard();
}

btnClose.addEventListener('click', async () => {
  if (!current) return;
  const ok = await confirmAction('Close guessing now?', 'Nobody will be able to pick a number after this.', 'Close');
  if (!ok) return;
  const { error } = await supabase.from('rounds').update({ status: 'closed' }).eq('id', current.id);
  showSnackbar(error ? `Could not close: ${error.message}` : 'Guessing closed');
  await loadDashboard();
});

btnReveal.addEventListener('click', async () => {
  if (!current) return;
  const stillOpen = current.status === 'open' && Date.now() < Date.parse(current.closes_at);
  const ok = await confirmAction(
    'Reveal the count?',
    stillOpen
      ? 'Guessing is still open. Revealing closes it and publishes the count and winner on the site.'
      : 'This publishes the count and the winner on the site.',
    'Reveal',
  );
  if (!ok) return;
  const { error } = await supabase.rpc('reveal_round', { p_round_id: current.id });
  showSnackbar(error ? `Could not reveal: ${error.message}` : 'Revealed!');
  await loadDashboard();
});

// ---------- CSV export ----------
function csvCell(value: string): string {
  // Stop spreadsheet apps from running a cell as a formula.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

$('#btn-csv').addEventListener('click', () => {
  if (!current) return;
  const rows = [
    ['number', 'first_name', 'email', 'created_at'],
    ...guesses.map((g) => [String(g.number), g.first_name, g.email, g.created_at]),
  ];
  const csv = rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `round-${current.id}-guesses.csv`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---------- Photo upload (create and edit) ----------
/** Resizes the photo, uploads it to the bag-photos bucket and returns its public URL. */
async function uploadPhoto(file: File): Promise<string> {
  const blob = await resizeImage(file);
  const path = `round-${Date.now()}.jpg`;
  const upload = await supabase.storage
    .from('bag-photos')
    .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (upload.error) throw upload.error;
  return supabase.storage.from('bag-photos').getPublicUrl(path).data.publicUrl;
}

// ---------- Edit round ----------
btnEdit.addEventListener('click', () => {
  if (!current) return;
  const revealed = current.status === 'revealed';
  editForm.dataset.roundId = String(current.id);
  editTitle.value = current.title;
  editPrize.value = current.prize;
  editCloses.value = toDateTimeLocal(current.closes_at);
  editAnswer.value = currentAnswer === null ? '' : String(currentAnswer);
  // After the reveal the winner is already picked from this count, so lock it.
  editAnswer.disabled = revealed;
  editAnswer.supportingText = revealed ? 'Locked after the reveal' : 'Never shown until you reveal';
  editPhoto.value = '';
  editMsg.textContent = '';
  editForm.hidden = false;
  editTitle.focus();
});

$('#edit-cancel').addEventListener('click', () => {
  editForm.hidden = true;
});

editForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!current) return;
  const round = current;
  const revealed = round.status === 'revealed';

  const closesAt = new Date(editCloses.value);
  const answer = Number(editAnswer.value);
  if (Number.isNaN(closesAt.getTime())) {
    editMsg.textContent = 'Pick a closing date and time.';
    return;
  }
  if (!revealed && !(Number.isInteger(answer) && answer >= 1 && answer <= 100)) {
    editMsg.textContent = 'The secret count must be a whole number from 1 to 100.';
    return;
  }

  editSubmit.disabled = true;
  try {
    const changes: Partial<Round> = {
      title: editTitle.value.trim(),
      prize: editPrize.value.trim(),
      closes_at: closesAt.toISOString(),
    };

    const file = editPhoto.files?.[0];
    if (file) {
      editMsg.textContent = 'Uploading photo…';
      changes.photo_url = await uploadPhoto(file);
    }

    editMsg.textContent = 'Saving…';
    // .select() returns the updated rows, so a silent no-op (for example an
    // expired session that RLS filters out) shows up as an empty array.
    const { data, error } = await supabase.from('rounds').update(changes).eq('id', round.id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Nothing was saved. Try signing out and back in.');

    if (!revealed && answer !== currentAnswer) {
      const secret = await supabase
        .from('round_secrets')
        .update({ answer })
        .eq('round_id', round.id)
        .select('round_id');
      if (secret.error) throw secret.error;
      if (!secret.data?.length) throw new Error('The round was saved, but the secret count was not.');
    }

    editForm.hidden = true;
    editMsg.textContent = '';
    showSnackbar('Round updated');
    await loadDashboard();
  } catch (err) {
    editMsg.textContent = `Could not save: ${(err as Error).message}`;
  } finally {
    editSubmit.disabled = false;
  }
});

// ---------- Create round ----------
closesAtField.value = nextMondayEvening();

photoInput.addEventListener('change', () => {
  const file = photoInput.files?.[0];
  photoPreview.hidden = !file;
  if (file) photoPreview.src = URL.createObjectURL(file);
});

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(createForm);
  const file = photoInput.files?.[0];
  if (!file) return;

  createSubmit.disabled = true;
  createMsg.textContent = 'Uploading photo…';

  try {
    const photoUrl = await uploadPhoto(file);

    createMsg.textContent = 'Creating round…';
    const { error } = await supabase.rpc('create_round', {
      p_title: String(form.get('title')),
      p_prize: String(form.get('prize')),
      // datetime-local has no zone; new Date() reads it as local time.
      p_closes_at: new Date(String(form.get('closesAt'))).toISOString(),
      p_answer: Number(form.get('answer')),
      p_photo_url: photoUrl,
    });
    if (error) throw error;

    createForm.reset();
    closesAtField.value = nextMondayEvening();
    photoPreview.hidden = true;
    createMsg.textContent = '';
    showSnackbar('Round created. It is live on the home page.');
    await loadDashboard();
  } catch (err) {
    createMsg.textContent = `Could not create the round: ${(err as Error).message}`;
  } finally {
    createSubmit.disabled = false;
  }
});