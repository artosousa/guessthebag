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

function fact(icon: string, label: string, value: string): HTMLElement {
  const row = el('div', 'past-fact');
  const i = el('md-icon' as keyof HTMLElementTagNameMap, '', icon);
  i.setAttribute('aria-hidden', 'true');
  const text = el('div', '');
  text.append(el('span', 'past-label', label), el('strong', '', value));
  row.append(i, text);
  return row;
}

// textContent only (via el): names, titles and prizes are data, never markup.
function card(r: PastRound): HTMLElement {
  const article = el('article', 'card past-card');

  if (r.photo_url) {
    const img = el('img', 'past-photo');
    img.src = r.photo_url;
    img.alt = `The bag for ${r.title}`;
    img.loading = 'lazy';
    article.append(img);
  }

  const body = el('div', 'past-body');
  body.append(
    el('span', 'past-title', r.title),
    el(
      'strong',
      'past-winner',
      r.winner_first_name ?? 'No winner',
    ),
    el(
      'p',
      'muted',
      r.winner_first_name ? `Won with a guess of ${r.winner_number}` : 'Nobody guessed. Prize carried over.',
    ),
  );

  const facts = el('div', 'past-facts');
  facts.append(
    fact('pets', 'Beanie Babies', String(r.revealed_count)),
    fact('redeem', 'Prize', r.prize),
    fact('event', 'Date', formatShortDate(r.closes_at)),
  );
  body.append(facts);
  article.append(body);
  return article;
}

async function load(): Promise<void> {
  const { data, error } = await supabase.rpc('get_past_rounds');
  $('#winners-loading').hidden = true;
  if (error) {
    $('#winners-none-title').textContent = "Couldn't load past rounds";
    $('#winners-empty').textContent = 'Something went wrong. Please refresh the page.';
    $('#winners-none').hidden = false;
    return;
  }
  const rounds = data as PastRound[];
  $('#winners-none').hidden = rounds.length > 0;
  list.replaceChildren(...rounds.map(card));
}

void load();