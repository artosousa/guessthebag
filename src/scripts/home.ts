// Home page live strip: this week's prize, time left and numbers still open.
// Reads the same round and board data as the game on /play.
import { supabase } from '../lib/supabase';
import { isAcceptingGuesses, nextWeekdayAt, splitDuration } from '../lib/format';
import { NEXT_ROUND_OPENS, TIMEZONE } from '../lib/config';
import { $ } from '../lib/ui';
import type { BoardEntry, Round } from '../lib/types';

const live = $('#live');

/** "3d 20h 36m 05s": always shows seconds, so the strip ticks every second. */
function ticker(ms: number): string {
  const { days, hours, minutes, seconds } = splitDuration(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const parts = [`${pad(minutes)}m`, `${pad(seconds)}s`];
  if (days > 0 || hours > 0) parts.unshift(`${hours}h`);
  if (days > 0) parts.unshift(`${days}d`);
  return parts.join(' ');
}
let round: Round | null = null;
let taken = 0;

async function refresh(): Promise<void> {
  try {
    const { data, error } = await supabase
      .from('rounds')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    round = data as Round | null;
    if (round) {
      const board = await supabase.rpc('get_board', { p_round_id: round.id });
      if (board.error) throw board.error;
      taken = (board.data as BoardEntry[]).length;
    }
    render();
  } catch (err) {
    // The strip is extra: if it can't load, leave it hidden.
    console.error(err);
  }
}

function render(): void {
  live.hidden = !round;
  if (!round) return;

  // textContent only: the prize is data, never markup.
  $('#live-prize').textContent = round.prize;

  if (round.status === 'revealed') {
    const { weekday, hour, minute } = NEXT_ROUND_OPENS;
    const opensAt = nextWeekdayAt(TIMEZONE, weekday, hour, minute);
    $('#live-time-label').textContent = 'Next round opens in';
    $('#live-time').textContent = ticker(opensAt - Date.now());
    $('#live-open-label').textContent = 'In the bag';
    $('#live-open').textContent = String(round.revealed_count ?? '');
    $('#live-go').firstChild!.textContent = 'See the results ';
    return;
  }

  if (isAcceptingGuesses(round)) {
    $('#live-time-label').textContent = 'Time left';
    $('#live-time').textContent = ticker(Date.parse(round.closes_at) - Date.now());
    $('#live-open-label').textContent = 'Numbers still open';
    $('#live-open').textContent = `${100 - taken} of 100`;
    $('#live-go').firstChild!.textContent = 'Play now ';
  } else {
    $('#live-time-label').textContent = 'Guessing';
    $('#live-time').textContent = 'Closed, count coming soon';
    $('#live-open-label').textContent = 'Numbers taken';
    $('#live-open').textContent = String(taken);
    $('#live-go').firstChild!.textContent = 'See the board ';
  }
}

window.setInterval(render, 1000);
window.setInterval(() => {
  if (document.visibilityState === 'visible') void refresh();
}, 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresh();
});
void refresh();
