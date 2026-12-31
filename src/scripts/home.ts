import type { MdDialog } from '@material/web/dialog/dialog.js';
import type { MdOutlinedTextField } from '@material/web/textfield/outlined-text-field.js';
import { supabase } from '../lib/supabase';
import { formatCountdown, formatDateTime, isAcceptingGuesses } from '../lib/format';
import { $, showSnackbar, waitForTurnstile } from '../lib/ui';
import type { BoardEntry, ReserveCode, ReserveResult, Round } from '../lib/types';

// ---------- Elements ----------
const grid = $('#grid');
const boardStats = $('#board-stats');
const roundTitle = $('#round-title');
const roundPrize = $('#round-prize');
const roundPhoto = $<HTMLImageElement>('#round-photo');
const photoLoading = $('#photo-loading');
const countdown = $('#countdown');
const resultBox = $('#result');
const boardSection = $('#board-section');
const noRound = $('#no-round');

const reserveDialog = $<MdDialog>('#reserve-dialog');
const reserveForm = $<HTMLFormElement>('#reserve-form');
const dialogNumber = $('#dialog-number');
const firstNameField = $<MdOutlinedTextField>('#first-name');
const emailField = $<MdOutlinedTextField>('#email');
const formError = $('#form-error');
const submitButton = $<HTMLElement & { disabled: boolean }>('#reserve-submit');

const successDialog = $<MdDialog>('#success-dialog');
const successNumber = $('#success-number');

// ---------- State ----------
let round: Round | null = null;
let board = new Map<number, BoardEntry>();
let selected: number | null = null;
let turnstileId: string | null = null;
let submitting = false;

const MESSAGES: Record<ReserveCode, string> = {
  number_taken: 'Someone just grabbed that number. Pick another one.',
  email_used: 'That email already has a number this week. One guess per person.',
  round_closed: 'Guessing has closed for this week.',
  round_not_found: "This week's round isn't open yet.",
  invalid_input: 'Please check your name and email.',
  captcha_failed: "We couldn't confirm you're a person. Please try again.",
  rate_limited: 'Too many tries. Wait a minute and try again.',
  server_error: 'Something went wrong on our end. Please try again.',
};

// ---------- Data ----------
async function loadRound(): Promise<void> {
  const { data, error } = await supabase
    .from('rounds')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  round = data as Round | null;
}

async function loadBoard(): Promise<void> {
  if (!round) {
    board = new Map();
    return;
  }
  const { data, error } = await supabase.rpc('get_board', { p_round_id: round.id });
  if (error) throw error;
  board = new Map((data as BoardEntry[]).map((entry) => [entry.number, entry]));
}

async function refresh(): Promise<void> {
  try {
    await loadRound();
    await loadBoard();
    render();
  } catch (err) {
    console.error(err);
    showSnackbar("Couldn't load the board. We'll keep trying.");
  }
}

// ---------- Rendering ----------
function buildGrid(): void {
  const frag = document.createDocumentFragment();
  for (let n = 1; n <= 100; n++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cell';
    cell.dataset.n = String(n);
    // n is a number we generated, so this innerHTML is safe.
    cell.innerHTML = `<md-focus-ring></md-focus-ring><md-ripple></md-ripple><span class="cell-n">${n}</span><span class="cell-name"></span>`;
    frag.append(cell);
  }
  grid.append(frag);
}

function render(): void {
  const hasRound = round !== null;
  boardSection.hidden = !hasRound;
  noRound.hidden = hasRound;
  if (!round) {
    roundTitle.textContent = 'No round open';
    roundPrize.textContent = 'Coming soon';
    photoLoading.hidden = true;
    return;
  }

  roundTitle.textContent = round.title;
  roundPrize.textContent = round.prize;

  if (round.photo_url && roundPhoto.src !== round.photo_url) {
    roundPhoto.src = round.photo_url;
    roundPhoto.onload = () => {
      roundPhoto.hidden = false;
      photoLoading.hidden = true;
    };
  } else if (!round.photo_url) {
    photoLoading.hidden = true;
  }

  renderBoard();
  renderResult();
  tick();
}

function renderBoard(): void {
  if (!round) return;
  const open = isAcceptingGuesses(round);

  for (const cell of grid.querySelectorAll<HTMLButtonElement>('.cell')) {
    const n = Number(cell.dataset.n);
    const entry = board.get(n);
    // textContent, never innerHTML: first names come from the public.
    cell.querySelector('.cell-name')!.textContent = entry?.first_name ?? '';
    cell.classList.toggle('taken', Boolean(entry));
    cell.classList.toggle('winner', Boolean(entry?.is_winner));
    cell.classList.toggle('answer', round.status === 'revealed' && round.revealed_count === n);
    cell.disabled = !open || Boolean(entry);
    cell.setAttribute(
      'aria-label',
      entry ? `Number ${n}, taken by ${entry.first_name}` : open ? `Number ${n}, available` : `Number ${n}`,
    );
  }

  const left = 100 - board.size;
  boardStats.textContent = open
    ? `${board.size} taken, ${left} still open`
    : `${board.size} people guessed`;
}

function renderResult(): void {
  if (!round || round.status !== 'revealed') {
    resultBox.hidden = true;
    return;
  }
  const winner = [...board.values()].find((e) => e.is_winner);
  resultBox.replaceChildren();

  const headline = document.createElement('p');
  headline.className = 'md-typescale-title-large';
  headline.textContent = `There were ${round.revealed_count} in the bag.`;

  const detail = document.createElement('p');
  detail.textContent = winner
    ? `${winner.first_name} wins with ${winner.number}. Congratulations!`
    : 'Everyone went over, so the prize rolls over to next week.';

  resultBox.append(headline, detail);
  resultBox.hidden = false;
}

function tick(): void {
  if (!round) return;
  if (round.status === 'revealed') {
    countdown.textContent = 'This round is finished.';
    return;
  }
  const msLeft = Date.parse(round.closes_at) - Date.now();
  if (msLeft <= 0 || round.status === 'closed') {
    countdown.textContent = 'Guessing is closed. The count is revealed soon.';
    return;
  }
  countdown.textContent = `${formatCountdown(msLeft)} · closes ${formatDateTime(round.closes_at)}`;
}

// ---------- Reserve flow ----------
function showFormError(message: string | null): void {
  formError.textContent = message ?? '';
  formError.hidden = !message;
}

function setSubmitting(value: boolean): void {
  submitting = value;
  submitButton.disabled = value;
  submitButton.textContent = value ? 'Reserving…' : 'Reserve';
}

async function prepareTurnstile(): Promise<void> {
  try {
    const turnstile = await waitForTurnstile();
    if (turnstileId) {
      turnstile.reset(turnstileId);
    } else {
      turnstileId = turnstile.render('#turnstile', {
        sitekey: import.meta.env.PUBLIC_TURNSTILE_SITE_KEY,
        appearance: 'interaction-only',
        theme: 'auto',
      });
    }
  } catch {
    showFormError('The spam check did not load. Check your connection and reload the page.');
  }
}

function openReserve(n: number): void {
  selected = n;
  dialogNumber.textContent = String(n);
  showFormError(null);
  emailField.error = false;
  emailField.errorText = '';

  // Prefill from last time on this device.
  try {
    const saved = JSON.parse(localStorage.getItem('gtb:me') ?? '{}');
    if (saved.firstName && !firstNameField.value) firstNameField.value = saved.firstName;
    if (saved.email && !emailField.value) emailField.value = saved.email;
  } catch {
    /* storage unavailable: ignore */
  }

  reserveDialog.show();
  void prepareTurnstile();
}

async function submitReserve(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (submitting || !round || selected === null) return;

  const form = new FormData(reserveForm);
  const firstName = String(form.get('firstName') ?? '').trim();
  const email = String(form.get('email') ?? '').trim();
  const token = turnstileId ? window.turnstile?.getResponse(turnstileId) : undefined;

  if (!token) {
    showFormError('One second: we are checking you are not a robot. Try again in a moment.');
    return;
  }

  setSubmitting(true);
  showFormError(null);

  try {
    const res = await fetch('/api/reserve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        roundId: round.id,
        number: selected,
        firstName,
        email,
        token,
        website: form.get('website'),
      }),
    });

    const result: ReserveResult =
      res.status === 429 ? { ok: false, code: 'rate_limited' } : await res.json();

    if (result.ok) {
      try {
        localStorage.setItem('gtb:me', JSON.stringify({ firstName, email }));
      } catch {
        /* ignore */
      }
      reserveDialog.close();
      showSuccess(result.number);
      await refresh();
      return;
    }

    if (result.code === 'email_used') {
      emailField.error = true;
      emailField.errorText = MESSAGES.email_used;
    } else if (result.code === 'number_taken' || result.code === 'round_closed') {
      reserveDialog.close();
      showSnackbar(MESSAGES[result.code]);
      await refresh();
    } else {
      showFormError(MESSAGES[result.code] ?? MESSAGES.server_error);
    }
  } catch (err) {
    console.error(err);
    showFormError('Network hiccup. Check your connection and try again.');
  } finally {
    setSubmitting(false);
    if (turnstileId) window.turnstile?.reset(turnstileId);
  }
}

// ---------- Success + sharing ----------
function showSuccess(n: number): void {
  successNumber.textContent = String(n);

  const url = `${location.origin}/`;
  const text = `I picked #${n} in Marcus's stuffed-animal bag. Grab a number before they're gone:`;
  const both = `${text} ${url}`;

  $('#share-sms').setAttribute('href', `sms:?&body=${encodeURIComponent(both)}`);
  $('#share-whatsapp').setAttribute('href', `https://wa.me/?text=${encodeURIComponent(both)}`);
  $('#share-facebook').setAttribute('href', `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`);

  const nativeShare = $('#share-native');
  nativeShare.hidden = !('share' in navigator);
  nativeShare.onclick = () => {
    navigator.share({ title: 'Guess the Bag', text, url }).catch(() => {});
  };

  $('#share-copy').onclick = () => {
    navigator.clipboard
      .writeText(url)
      .then(() => showSnackbar('Link copied'))
      .catch(() => showSnackbar(url, 8000));
  };

  successDialog.show();
}

// ---------- Wire up ----------
buildGrid();

grid.addEventListener('click', (event) => {
  const cell = (event.target as HTMLElement).closest<HTMLButtonElement>('.cell');
  if (cell && !cell.disabled) openReserve(Number(cell.dataset.n));
});

reserveForm.addEventListener('submit', (event) => void submitReserve(event));
$('#reserve-cancel').addEventListener('click', () => reserveDialog.close());
$('#success-close').addEventListener('click', () => successDialog.close());

// Keep the countdown and the board fresh.
window.setInterval(() => {
  tick();
  if (round && !isAcceptingGuesses(round)) renderBoard();
}, 1000);

window.setInterval(() => {
  if (document.visibilityState === 'visible' && !reserveDialog.open) void refresh();
}, 15_000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresh();
});

void refresh();