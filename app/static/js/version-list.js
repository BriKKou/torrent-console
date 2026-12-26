// Liste des versions d'un film, d'un épisode ou d'un pack : version choisie épinglée, puis par résolution
import { fetchBitrate, fetchProviders } from './api.js';
import { RESOLUTIONS } from './constants.js';
import { el } from './dom.js';
import { formatBitrate, plural } from './format.js';
import { badges, details, sendButton, siteLink } from './parts.js';

const MAX_BITRATES = 20; // débits demandés au plus par liste : un appel à la source chacun
let listId = 0;          // écarte les débits d'une liste qui n'est plus affichée

/** Arrête de demander les débits de la liste affichée. */
export const dropList = () => { listId += 1; };

/**
 * Affiche dans `container` les versions données, et la version `chosen` épinglée en tête s'il y en a une
 * (elle est ajoutée à la liste si la source ne l'a pas retrouvée). Renvoie le nombre de versions listées.
 */
export function showVersionList(container, versions, chosen = null) {
  dropList();
  const listed = !chosen || versions.some((r) => r.id === chosen.id) ? versions : sortVersions([...versions, chosen]);
  const bitrates = new Map(); // id -> ses emplacements de débit (deux pour la version choisie)
  const bitrateSpan = (r) => {
    const span = el('span', { class: 'meta vrow__bitrate', title: 'Débit vidéo' });
    bitrates.set(r.id, [...(bitrates.get(r.id) || []), span]);
    return span;
  };
  container.replaceChildren(
    ...(chosen ? [pinnedVersion(chosen, bitrateSpan(chosen)), el('p', { class: 'vlabel' }, 'Toutes les versions')] : []),
    ...groupByResolution(listed, bitrateSpan, chosen?.id));
  const ordered = chosen ? [chosen, ...listed.filter((r) => r.id !== chosen.id)] : listed;
  showBitrates(ordered, bitrates, listId);
  return listed.length;
}

// Débits vidéo, un par un dans l'ordre affiché, si la source sait les donner
async function showBitrates(releases, spans, id) {
  const provider = (await fetchProviders()).find((p) => p.key === releases[0]?.provider);
  if (!provider?.features.includes('video_bitrate')) return;
  for (const release of releases.slice(0, MAX_BITRATES)) {
    if (id !== listId) return;
    const show = (text) => spans.get(release.id).forEach((span) => { span.textContent = text; });
    show('…');
    try {
      const { kbps } = await fetchBitrate(release);
      show(kbps ? formatBitrate(kbps) : 'débit ?');
    } catch {
      show('');
      return; // source qui freine ou en erreur : on n'insiste pas
    }
  }
}

// Même ordre que le serveur : résolution, puis taille décroissante
const sortVersions = (releases) => releases.sort((a, b) =>
  RESOLUTIONS.indexOf(a.resolution) - RESOLUTIONS.indexOf(b.resolution) || b.size - a.size);

// Les versions arrivent déjà triées : on les regroupe sans changer l'ordre
function groupByResolution(releases, bitrateSpan, chosenId) {
  const groups = new Map();
  for (const release of releases) {
    if (!groups.has(release.resolution)) groups.set(release.resolution, []);
    groups.get(release.resolution).push(release);
  }
  return [...groups].map(([resolution, items]) => el('section', { class: `vgroup vgroup--${resolution}` },
    el('h3', {}, el('span', {}, resolution), el('span', { class: 'vgroup__count' }, plural(items.length, 'version'))),
    items.map((release) => versionRow(release, bitrateSpan(release), { chosen: release.id === chosenId }))));
}

// La version cliquée, épinglée en tête et encadrée : on voit tout de suite d'où l'on part
const pinnedVersion = (release, bitrate) => el('section', { class: 'vpinned' },
  el('p', { class: 'vlabel vlabel--pinned' }, 'Version sélectionnée'),
  versionRow(release, bitrate, { withResolution: true }));

// Badges réduits, sur une 2e ligne ; dans un groupe, sans la résolution (déjà dans sa bande)
const versionRow = (release, bitrate, { withResolution = false, chosen = false } = {}) =>
  el('div', { class: chosen ? 'vrow vrow--chosen' : 'vrow' },
    el('div', { class: 'vrow__info' },
      el('p', { class: 'file' }, siteLink(release, release.title)),
      el('div', { class: 'vrow__line' }, badges(release, { small: true, withResolution }), details(release), bitrate)),
    el('div', { class: 'vrow__actions' },
      chosen ? el('span', { class: 'vrow__chosen' }, 'Sélectionnée') : null,
      sendButton(release, { compact: true })));
