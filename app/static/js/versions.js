import { fetchMetadata, fetchVersions } from './api.js';
import { $, el } from './dom.js';
import { formatRuntime, plural } from './format.js';
import { allocineUrl, externalLink, imdbUrl, ratingContent } from './parts.js';
import { showSeries } from './series.js';
import { dropList, showVersionList } from './version-list.js';

const KIND_LABELS = { movie: 'Film', tv: 'Série' };
let requestId = 0; // écarte les réponses d'une fenêtre déjà refermée ou remplacée

/** Fenêtre d'un titre : sa fiche (TMDb), puis ses versions (film) ou ses saisons et épisodes (série). */
export function mountVersions() {
  $('versions-close').addEventListener('click', closeVersions);
  $('versions-backdrop').addEventListener('click', closeVersions);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('versions').hidden) closeVersions();
  });
}

/** `direct` (série) : aller tout de suite aux versions de l'épisode ou du pack de la release. */
export async function openVersions(release, { direct = false } = {}) {
  const id = ++requestId;
  const isCurrent = () => id === requestId;
  const series = release.kind === 'tv';
  const body = $('versions-body');
  dropList();
  showIntro(release);
  body.replaceChildren(el('div', { class: 'loading' },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', {}, series ? 'Recherche de toutes les saisons…' : 'Recherche de toutes les versions…')));
  body.scrollTop = 0;
  $('versions').hidden = false;
  $('versions-backdrop').hidden = false;

  fetchMetadata(release).then((info) => {
    if (isCurrent()) completeIntro(release, info);
  });
  const count = (text) => { $('versions-count').textContent = text; };
  try {
    if (series) {
      await showSeries(body, release, { direct, onCount: count, isCurrent });
      return;
    }
    const found = (await fetchVersions(release)).releases;
    if (!isCurrent()) return;
    const total = showVersionList(body, found, release);
    count(`${plural(total, 'version')} disponible${total > 1 ? 's' : ''}`);
  } catch (error) {
    if (isCurrent()) body.replaceChildren(el('p', { class: 'empty' }, `Versions indisponibles : ${error.message}`));
  }
}

function closeVersions() {
  requestId += 1;
  dropList();
  $('versions').hidden = true;
  $('versions-backdrop').hidden = true;
}

// Fiche du titre : ce qui est connu tout de suite, complété ensuite par TMDb
function showIntro(release) {
  const poster = $('versions-poster');
  poster.className = 'poster';
  poster.replaceChildren(release.name.charAt(0).toUpperCase());
  const year = release.kind === 'tv' ? release.show_year : release.year;
  $('versions-title').replaceChildren(release.name, year ? el('span', {}, ` ${year}`) : '');
  $('versions-sub').textContent = introLine(release, {});
  $('versions-rating').hidden = true;
  $('versions-overview').hidden = true;
  $('versions-count').textContent = '';
  $('versions-links').replaceChildren(externalLink(imdbUrl(release), 'IMDb ↗'), externalLink(allocineUrl(release), 'Allociné ↗'));
}

function completeIntro(release, info) {
  $('versions-sub').textContent = introLine(release, info);
  if (typeof info.rating === 'number') {
    $('versions-rating').replaceChildren(...ratingContent(info.rating));
    $('versions-rating').hidden = false;
  }
  if (info.overview) {
    $('versions-overview').textContent = info.overview;
    $('versions-overview').hidden = false;
  }
  if (info.imdb_id) $('versions-links').firstElementChild.href = imdbUrl(release, info.imdb_id);
  if (info.poster) {
    const poster = $('versions-poster');
    const image = el('img', { src: info.poster, alt: '', decoding: 'async', referrerpolicy: 'no-referrer' });
    image.addEventListener('load', () => poster.classList.add('loaded'));
    poster.append(image);
  }
}

const introLine = (release, info) => [
  KIND_LABELS[release.kind],
  info.runtime ? formatRuntime(info.runtime) : '',
  (info.genres || []).join(', '),
].filter(Boolean).join(' · ');
