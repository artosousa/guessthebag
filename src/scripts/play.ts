import type { MdDialog } from '@material/web/dialog/dialog.js';
import type { MdOutlinedTextField } from '@material/web/textfield/outlined-text-field.js';
import { supabase } from '../lib/supabase';
import {
  formatCountdown,
  formatDateTime,
  formatInZone,
  isAcceptingGuesses,
  nextWeekdayAt,
  splitDuration,
} from '../lib/format';
import { NEXT_ROUND_OPENS, PRIZE_SPONSOR, TIMEZONE } from '../lib/config';
import { confetti } from '../lib/confetti';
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
const noRound = $('#no-round');
const hero = $('#hero');
const heroPlay = $('#hero-play');
const complete = $('#complete');
const nextCountdown = $('#next-countdown');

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
/** Dev-only preview of a state with sample data. 'live' shows the real round. */
type Preview = 'live' | 'open' | 'closed' | 'none';
let preview: Preview = 'live';
/** The round we've already celebrated on this page load, so 15-second refreshes don't re-fire. */
let celebratedRound: number | null = null;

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
  if (preview !== 'live') return; // don't overwrite the sample data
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
  hero.hidden = !hasRound;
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
  renderComplete();
  tick();
}

// ---------- Round complete ----------
function renderComplete(): void {
  const done = round?.status === 'revealed';
  heroPlay.hidden = done;
  complete.hidden = !done;
  grid.classList.toggle('is-revealed', done);
  if (!round || !done) return;

  const winner = [...board.values()].find((e) => e.is_winner);
  const winnerCard = $('#winner-card');
  winnerCard.classList.toggle('no-winner', !winner);

  // textContent only: first names and prizes are data, never markup.
  $('#winner-badge').textContent = winner ? 'Winner' : 'No winner';
  $('#winner-name').textContent = winner ? winner.first_name : 'No guesses';
  $('#winner-msg').textContent = winner ? "You've won a prize!" : 'The prize carries over to next week.';
  $('#winner-detail').textContent = winner
    ? `Guessed ${winner.number} · Actual count ${round.revealed_count}`
    : `Actual count ${round.revealed_count}`;

  $('#complete-prize').textContent = round.prize;
  const sponsor = $('#complete-sponsor');
  sponsor.hidden = !PRIZE_SPONSOR;
  sponsor.textContent = PRIZE_SPONSOR ? `Courtesy of ${PRIZE_SPONSOR}` : '';

  updateNextRoundClock();

  // Celebrate once per round per visit, after the card has been laid out.
  if (winner && celebratedRound !== round.id) {
    celebratedRound = round.id;
    requestAnimationFrame(() => confetti(winnerCard));
  }
}

/** "3d 20h 36m 05s": always shows seconds, so it ticks. */
function ticker(ms: number): string {
  const { days, hours, minutes, seconds } = splitDuration(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const parts = [`${pad(minutes)}m`, `${pad(seconds)}s`];
  if (days > 0 || hours > 0) parts.unshift(`${hours}h`);
  if (days > 0) parts.unshift(`${days}d`);
  return parts.join(' ');
}

function nextRoundAt(): number {
  const { weekday, hour, minute } = NEXT_ROUND_OPENS;
  return nextWeekdayAt(TIMEZONE, weekday, hour, minute);
}

function updateNextRoundClock(): void {
  const opensAt = nextRoundAt();
  nextCountdown.textContent = ticker(opensAt - Date.now());
  $('#next-when').textContent = formatInZone(opensAt, TIMEZONE);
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
    // Hover tooltip: who has it.
    if (entry) cell.title = entry.is_winner ? `Winner: ${entry.first_name}` : `Taken by ${entry.first_name}`;
    else cell.removeAttribute('title');
    cell.setAttribute(
      'aria-label',
      entry ? `Number ${n}, taken by ${entry.first_name}` : open ? `Number ${n}, available` : `Number ${n}`,
    );
  }

  $('#board-title').textContent = round.status === 'revealed' ? 'Final board' : 'Pick your number';

  const left = 100 - board.size;
  boardStats.textContent = open
    ? `${board.size} taken, ${left} still open`
    : `${board.size} people guessed`;
}

function tick(): void {
  if (!round) return;
  if (round.status === 'revealed') {
    countdown.textContent = 'This round is finished.';
    updateNextRoundClock();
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
        theme: 'light',
        callback: () => showFormError(null),
        // Without these, a failed check is invisible and Reserve just keeps
        // saying "One second". Show the reason instead.
        'error-callback': (code: string) => {
          console.warn('Turnstile error', code);
          showFormError(
            code.startsWith('110200')
              ? `The spam check doesn't allow this address (${location.hostname}). Add it to the widget's hostnames in Cloudflare.`
              : `The spam check failed (error ${code}). Reload the page and try again.`,
          );
          return true; // handled: don't throw in the console as well
        },
        'expired-callback': () => {
          if (turnstileId) window.turnstile?.reset(turnstileId);
        },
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
  if (preview === 'live') void prepareTurnstile();
}

async function submitReserve(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (submitting || !round || selected === null) return;

  const form = new FormData(reserveForm);
  const firstName = String(form.get('firstName') ?? '').trim();
  const email = String(form.get('email') ?? '').trim();
  if (preview !== 'live') {
    // Preview: claim the tile locally, nothing is sent.
    board.set(selected, { number: selected, first_name: firstName || 'You', is_winner: false });
    reserveDialog.close();
    renderBoard();
    showSuccess(selected);
    return;
  }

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
/** Copies text, falling back to a long snackbar the visitor can copy from. */
function copyText(text: string, done: string): void {
  if (!navigator.clipboard) {
    showSnackbar(text, 8000);
    return;
  }
  navigator.clipboard
    .writeText(text)
    .then(() => showSnackbar(done))
    .catch(() => showSnackbar(text, 8000));
}

function showSuccess(n: number): void {
  successNumber.textContent = String(n);

  const url = `${location.origin}/`;
  const text =
    "Our goalie Marcus can't be at the rink right now, so we put his favourite post-game tradition online. How many Beanie Babies are in the bag?";
  const both = `${text} ${url}`;
  $('#share-text').textContent = text;

  $('#share-sms').setAttribute('href', `sms:?&body=${encodeURIComponent(both)}`);
  $('#share-whatsapp').setAttribute('href', `https://wa.me/?text=${encodeURIComponent(both)}`);
  $('#share-facebook').setAttribute('href', `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`);

  // Web Share where the browser has it (mostly phones), otherwise copy the message.
  $('#share-team').onclick = () => {
    if ('share' in navigator) {
      navigator
        .share({ title: 'Guess how many', text, url })
        .then(() => showSnackbar('Thanks for sharing!'))
        .catch((err: DOMException) => {
          // AbortError means the visitor closed the share sheet: nothing to do.
          if (err.name !== 'AbortError') copyText(both, 'Message copied. Paste it to your team.');
        });
    } else {
      copyText(both, 'Message copied. Paste it to your team.');
    }
  };

  successDialog.show();
  // Confetti after the dialog has opened and laid out. confetti() skips reduced motion.
  successDialog.addEventListener(
    'opened',
    () => {
      const card = $('#success-card');
      confetti(card, card);
    },
    { once: true },
  );
}

// ---------- Preview (dev only) ----------
const SAMPLE_NAMES = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Riley', 'Casey', 'Morgan', 'Jamie', 'Avery', 'Quinn'];
let liveRound: Round | null = null;
let liveBoard = new Map<number, BoardEntry>();

function sampleBoard(winnerNumber: number | null): Map<number, BoardEntry> {
  const taken = [3, 7, 12, 18, 21, 25, 30, 33, 38, 41, 44, 47, 52, 55, 58, 63, 66, 70, 74, 79, 81, 88, 92, 97];
  return new Map(
    taken.map((n, i) => [n, { number: n, first_name: SAMPLE_NAMES[i % SAMPLE_NAMES.length], is_winner: n === winnerNumber }]),
  );
}

function setPreview(next: Preview): void {
  if (preview === 'live') {
    liveRound = round;
    liveBoard = board;
  }
  preview = next;
  for (const b of document.querySelectorAll<HTMLButtonElement>('#preview-toggle button')) {
    b.setAttribute('aria-pressed', String(b.dataset.preview === next));
  }
  if (next === 'live') {
    round = liveRound;
    board = liveBoard;
    render();
    void refresh();
    return;
  }
  if (next === 'none') {
    round = null;
    board = new Map();
    render();
    return;
  }
  const base: Round = {
    id: -1,
    title: 'Round # 1',
    prize: liveRound?.prize ?? 'Signed Puck',
    photo_url: liveRound?.photo_url ?? '/story/bag.png',
    closes_at: new Date(Date.now() + (4 * 24 + 8) * 3_600_000).toISOString(),
    status: 'open',
    revealed_count: null,
    winner_guess_id: null,
    created_at: new Date().toISOString(),
  };
  round = next === 'open' ? base : { ...base, status: 'revealed', revealed_count: 45, closes_at: new Date().toISOString() };
  board = sampleBoard(next === 'open' ? null : 44);
  celebratedRound = null;
  render();
}

// Dev only: /play?preview=open or ?preview=closed opens straight into a state.
const previewParam = new URLSearchParams(location.search).get('preview');
const startPreview = document.querySelector('#preview-toggle') && (previewParam === 'open' || previewParam === 'closed' || previewParam === 'none')
  ? (previewParam as Preview)
  : null;

document.querySelector('#preview-toggle')?.addEventListener('click', (event) => {
  const b = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-preview]');
  if (b) setPreview(b.dataset.preview as Preview);
});

// ---------- Wire up ----------
buildGrid();

// "Next round": look for a new round now; if there isn't one yet, say when it opens.
$('#next-round').addEventListener('click', async () => {
  if (preview === 'live') await refresh();
  if (round?.status === 'revealed') {
    showSnackbar(`The next round opens ${formatInZone(nextRoundAt(), TIMEZONE)}.`);
  } else {
    $('#hero').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
});

// Click the winner card to celebrate again.
$('#winner-card').addEventListener('click', (event) => {
  const card = event.currentTarget as HTMLElement;
  if (!card.classList.contains('no-winner')) confetti(card);
});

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

void refresh().then(() => {
  if (startPreview) setPreview(startPreview);
});
