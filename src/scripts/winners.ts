import { supabase } from '../lib/supabase';
import { formatShortDate } from '../lib/format';
import { $ } from '../lib/ui';
import type { PastRound } from '../lib/types';

const list = $('#winners');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function card(r: PastRound): HTMLElement {
  const article = el('article', 'card winner-card');

  if (r.photo_url) {
    const img = el('img', '');
    img.src = r.photo_url;
    img.alt = `The bag for ${r.title}`;
    img.loading = 'lazy';
    article.append(img);
  }

  const body = el('div', 'body');
  body.append(
    el('span', 'md-typescale-label-large muted', `${r.title} · ${formatShortDate(r.closes_at)}`),
    el('strong', 'md-typescale-title-large', `${r.revealed_count} in the bag`),
    el(
      'p',
      '',
      r.winner_first_name
        ? `${r.winner_first_name} won with ${r.winner_number}.`
        : 'Everyone went over. Prize rolled over.',
    ),
    el('p', 'muted', `Prize: ${r.prize} · ${r.entries} guesses`),
  );
  article.append(body);
  return article;
}

async function load(): Promise<void> {
  const { data, error } = await supabase.rpc('get_past_rounds');
  $('#winners-loading').hidden = true;
  if (error) {
    $('#winners-empty').textContent = 'Could not load past rounds. Please refresh.';
    $('#winners-empty').hidden = false;
    return;
  }
  const rounds = data as PastRound[];
  $('#winners-empty').hidden = rounds.length > 0;
  list.replaceChildren(...rounds.map(card));
}

void load();