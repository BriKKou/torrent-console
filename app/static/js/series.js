// Contenu de la fenêtre pour une série, en deux étapes :
// 1. les saisons (onglets), leurs packs et leurs épisodes ; 2. les versions d'un épisode ou d'un pack.
// Les onglets restent affichés à l'étape 2, pour remonter à une saison ou passer à une autre.
import { fetchSeason, fetchSeries } from './api.js';
import { RESOLUTIONS } from './constants.js';
import { el, setPressed } from './dom.js';
import { plural } from './format.js';
import { dropList, showVersionList } from './version-list.js';

const COMPLETE = 'complete'; // onglet des intégrales et packs de plusieurs saisons
const OTHER = 'other';       // releases dont le nom ne dit ni saison ni épisode

const two = (number) => String(number).padStart(2, '0');
const seasonName = (number) => (number === 0 ? 'Hors-série' : `Saison ${number}`);

/** Onglet d'une release, et son épisode s'il n'y en a qu'un à montrer. */
function target(release) {
  if (release.complete || release.seasons.length > 1) return { tab: COMPLETE };
  if (!release.seasons.length) return { tab: OTHER };
  return {
    tab: release.seasons[0],
    ...(release.episodes.length && { episode: release.episodes[0] }),
    ...(release.extra && { extra: true }),
  };
}

const inSeason = (release, number) => release.seasons.length === 1 && release.seasons[0] === number;
const packsOf = (releases, number) => releases.filter((r) => inSeason(r, number) && !r.episodes.length && !r.extra);
const extrasOf = (releases, number) => releases.filter((r) => inSeason(r, number) && r.extra);
const episodeOf = (releases, number, episode) => releases.filter((r) => inSeason(r, number) && r.episodes.includes(episode));

/** Releases d'un onglet (packs complets), d'un épisode, ou des bonus et parties d'une saison. */
function releasesOf(releases, { tab, episode, extra }) {
  if (episode !== undefined) return episodeOf(releases, tab, episode);
  if (extra && typeof tab === 'number') return extrasOf(releases, tab);
  if (typeof tab === 'number') return packsOf(releases, tab);
  return releases.filter((r) => target(r).tab === tab);
}

/**
 * Remplit `body` avec la série de la release cliquée. `direct` : ouvrir tout de suite les versions
 * de son épisode ou pack. `onCount` reçoit le texte du compteur, `isCurrent` dit si la fenêtre
 * montre toujours cette série.
 */
export async function showSeries(body, release, { direct, onCount, isCurrent }) {
  const found = await fetchSeries(release);
  if (!isCurrent()) return;
  const { show, partial } = found;
  const releases = found.releases.some((r) => r.id === release.id) ? found.releases : [...found.releases, release];
  const known = new Set(releases.map((r) => r.id));
  const episodeLists = new Map(); // saison -> épisodes TMDb
  const searched = new Set();     // saisons déjà recherchées à part (liste partielle)
  let view = direct ? target(release) : { tab: target(release).tab, list: true };

  const tabs = el('div', { class: 'seasons', role: 'group', 'aria-label': 'Saisons' });
  const content = el('div');
  body.replaceChildren(tabs, content);

  function go(next) {
    view = next;
    render();
    body.scrollTop = 0;
    loadSeason(view.tab);
  }

  function tabList() {
    const numbers = new Set((show.seasons || []).filter((s) => s.number > 0 && s.episodes).map((s) => s.number));
    releases.filter((r) => r.seasons.length === 1).forEach((r) => numbers.add(r.seasons[0]));
    const list = [...numbers].sort((a, b) => a - b).map((n) => [n, seasonName(n)]);
    if (releases.some((r) => target(r).tab === COMPLETE)) list.push([COMPLETE, 'Intégrales']);
    if (releases.some((r) => target(r).tab === OTHER)) list.push([OTHER, 'Autres']);
    return list;
  }

  function renderTabs() {
    const scroll = tabs.scrollLeft;
    tabs.replaceChildren(...tabList().map(([tab, label]) => {
      const available = releases.some((r) => (typeof tab === 'number' ? inSeason(r, tab) : target(r).tab === tab));
      const button = el('button', { type: 'button', class: available ? 'chip' : 'chip chip--empty' }, label);
      setPressed(button, view.tab === tab);
      button.addEventListener('click', () => go({ tab, list: true }));
      return button;
    }));
    tabs.scrollLeft = scroll;
    const active = tabs.querySelector('[aria-pressed=true]');
    if (active) {
      const left = active.offsetLeft - tabs.offsetLeft;
      if (left < tabs.scrollLeft || left + active.offsetWidth > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = left;
    }
  }

  function render() {
    renderTabs();
    // Intégrales et « Autres » n'ont pas d'épisodes : directement leurs versions
    if (typeof view.tab !== 'number') {
      showVersions(releasesOf(releases, view));
    } else if (view.list) {
      showEpisodes(view.tab);
    } else {
      showVersions(releasesOf(releases, view));
    }
  }

  // Étape 1 : la saison entière, puis ses épisodes
  function showEpisodes(number) {
    dropList();
    const listed = episodeLists.get(number) || [];
    const count = (show.seasons || []).find((s) => s.number === number)?.episodes || 0;
    const numbers = new Set([
      ...Array.from({ length: count }, (_, i) => i + 1),
      ...listed.map((e) => e.number),
      ...releases.filter((r) => inSeason(r, number)).flatMap((r) => r.episodes),
    ]);
    const packs = packsOf(releases, number);
    const extras = extrasOf(releases, number);
    const integrales = releases.filter((r) => r.complete || (r.seasons.length > 1 && r.seasons.includes(number)));
    const rows = [...numbers].sort((a, b) => a - b).map((episode) => {
      const info = listed.find((e) => e.number === episode);
      const versions = episodeOf(releases, number, episode);
      const upcoming = info?.air_date && new Date(info.air_date) > new Date();
      return entry(`É${two(episode)}`, info?.name || `Épisode ${episode}`,
        info?.air_date ? new Date(info.air_date).toLocaleDateString('fr-FR') : '',
        versions, upcoming ? 'À venir' : 'Indisponible', () => go({ tab: number, episode }));
    });
    content.replaceChildren(
      entry('★', `${seasonName(number)} complète`, 'Tous les épisodes en un seul torrent', packs, 'Indisponible',
        () => go({ tab: number })),
      ...(extras.length
        ? [entry('+', 'Bonus et parties', 'Pas la saison entière', extras, '', () => go({ tab: number, extra: true }))]
        : []),
      ...(integrales.length
        ? [entry('∑', 'Intégrales', 'Plusieurs saisons, dont celle-ci', integrales, '', () => go({ tab: COMPLETE }))]
        : []),
      el('p', { class: 'vlabel' }, 'Épisodes'),
      rows.length ? el('div', {}, rows) : el('p', { class: 'empty' }, 'Aucun épisode connu pour cette saison'),
      ...(partial ? [el('p', { class: 'vnote' }, 'Série très fournie : la liste peut être incomplète.')] : []));
    onCount(`${plural(releases.length, 'torrent')} pour la série`);
  }

  // Étape 2 : les versions, comme pour un film
  function showVersions(versions) {
    const { tab, episode, extra } = view;
    const header = [];
    if (typeof tab === 'number') {
      const back = el('button', { type: 'button', class: 'btn btn--sm' }, '← Épisodes');
      back.addEventListener('click', () => go({ tab, list: true }));
      const name = (episodeLists.get(tab) || []).find((e) => e.number === episode)?.name;
      const whole = extra ? `${seasonName(tab)} · bonus et parties` : `${seasonName(tab)} complète`;
      const title = episode === undefined
        ? whole
        : [`S${two(tab)}E${two(episode)}`, name].filter(Boolean).join(' · ');
      header.push(el('div', { class: 'vhead' }, back, el('h3', {}, title)));
    }
    const list = el('div');
    content.replaceChildren(...header, list);
    // Épinglée seulement là où elle a sa place
    const chosen = releasesOf([release], view).length ? release : null;
    if (!versions.length && !chosen) {
      dropList();
      list.append(el('p', { class: 'empty' }, 'Aucune version disponible'));
      onCount('');
    } else {
      const total = showVersionList(list, versions, chosen);
      onCount(`${plural(total, 'version')} disponible${total > 1 ? 's' : ''}`);
    }
    // Un épisode absent ou rare se trouve aussi dans les packs de sa saison
    const packs = episode === undefined ? [] : packsOf(releases, tab);
    if (packs.length) {
      const button = el('button', { type: 'button', class: 'btn btn--sm vpacks' },
        `Voir les packs « ${seasonName(tab)} complète » (${packs.length})`);
      button.addEventListener('click', () => go({ tab }));
      content.append(button);
    }
  }

  function entry(mark, title, subtitle, versions, missing, onClick) {
    const resolutions = RESOLUTIONS.filter((res) => versions.some((r) => r.resolution === res));
    const button = el('button', { type: 'button', class: 'episode' },
      el('span', { class: 'episode__mark' }, mark),
      el('span', { class: 'episode__info' },
        el('span', { class: 'episode__title' }, title),
        subtitle ? el('span', { class: 'episode__sub' }, subtitle) : null),
      el('span', { class: 'episode__avail' },
        resolutions.map((res) => el('span', { class: res === '2160p' ? 'badge info' : 'badge' }, res)),
        el('span', { class: 'episode__count' }, versions.length ? plural(versions.length, 'version') : missing)));
    button.disabled = !versions.length;
    button.addEventListener('click', onClick);
    return button;
  }

  // Titres des épisodes (TMDb) et, si la liste est partielle, recherche visant la saison
  function loadSeason(number) {
    if (typeof number !== 'number') return;
    const redraw = () => {
      if (!isCurrent() || view.tab !== number) return;
      const scroll = body.scrollTop;
      render();
      body.scrollTop = scroll;
    };
    if (show.tmdb_id && !episodeLists.has(number)) {
      episodeLists.set(number, []);
      fetchSeason(show.tmdb_id, number).then(({ episodes }) => {
        episodeLists.set(number, episodes);
        redraw();
      }).catch(() => episodeLists.delete(number));
    }
    if (partial && !searched.has(number)) {
      searched.add(number);
      fetchSeries(release, number).then((more) => {
        const added = more.releases.filter((r) => !known.has(r.id) && known.add(r.id));
        if (!added.length) return;
        releases.push(...added);
        releases.sort((a, b) => RESOLUTIONS.indexOf(a.resolution) - RESOLUTIONS.indexOf(b.resolution) || b.size - a.size);
        redraw();
      }).catch(() => searched.delete(number));
    }
  }

  render();
  loadSeason(view.tab);
}
