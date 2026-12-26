"""Recherche par lots de 30 au-dessus des sources.

Les filtres que la source ne sait pas appliquer sont faits ici : on lit alors des pages
supplémentaires de la source (mises en cache) jusqu'à remplir le lot.
"""
import re
import threading
import time
import unicodedata
from dataclasses import dataclass, field

from errors import RateLimited
from models import FILTERS, Batch, Query, Release
from providers.base import Provider
from releases import describe, title_year

RESOLUTION_ORDER = ("2160p", "1080p", "720p", "SD")


def _normalize(title: str) -> str:
    """Titre comparable : sans accents, casse ni ponctuation."""
    plain = "".join(c for c in unicodedata.normalize("NFKD", title) if not unicodedata.combining(c))
    return " ".join(re.sub(r"[\W_]+", " ", plain.lower()).split())


def _by_quality(release: Release) -> tuple:
    """De la meilleure résolution à la moins bonne, puis de la plus grosse à la plus petite."""
    known = release.resolution in RESOLUTION_ORDER
    return RESOLUTION_ORDER.index(release.resolution) if known else len(RESOLUTION_ORDER), -release.size


@dataclass
class _Cursor:
    """Ce qui a déjà été lu chez une source pour une requête."""
    releases: list[Release] = field(default_factory=list)
    seen: set[str] = field(default_factory=set)
    next_page: int = 1
    last: bool = False
    total: int | None = None
    created: float = field(default_factory=time.monotonic)


class SearchService:
    BATCH_SIZE = 30
    MAX_CALLS = 5       # pages lues au plus par lot, quand les filtres locaux écartent beaucoup
    CACHE_TTL_S = 600
    MAX_CURSORS = 50
    MAX_VERSION_PAGES = 3   # versions d'un même titre lues au plus (300 torrents)
    MAX_SERIES_PAGES = 8    # une série compte bien plus de releases qu'un film
    MAX_OTHER_PAGES = 2     # pages lues sous les autres titres d'une série (titre original…)

    def __init__(self, providers: list[Provider]):
        self._providers = {provider.key: provider for provider in providers}
        self._cursors: dict[tuple, _Cursor] = {}
        self._series: dict[tuple, tuple[float, list[Release], bool]] = {}
        self._lock = threading.Lock()

    def provider(self, key: str) -> Provider:
        if key not in self._providers:
            raise ValueError("Source inconnue")
        return self._providers[key]

    def versions(self, provider_key: str, kind: str, title: str, name: str, year: str, season: str = "") -> list[Release]:
        """Toutes les versions d'un titre chez la source (pas seulement celles de la recherche affichée),
        de la meilleure résolution à la moins bonne, puis de la plus grosse à la plus petite."""
        provider = self.provider(provider_key)
        # Le site cherche dans les noms de fichiers : « Dune Deuxieme Partie », pas « Dune : Deuxième partie »
        query = Query(text=describe(title).name, kind=kind)
        found: dict[str, Release] = {}
        for page in range(1, self.MAX_VERSION_PAGES + 1):
            result = provider.search(query, page)
            found.update((r.id, r) for r in result.releases)
            if result.last:
                break
        same_title = lambda r: (r.name.lower(), r.year, r.season.split("E")[0]) == (name.lower(), year, season.split("E")[0])
        return sorted((r for r in found.values() if same_title(r)), key=_by_quality)

    def series(self, provider_key: str, title: str, names: list[str], year: str = "",
               season: int | None = None) -> tuple[list[Release], bool]:
        """Toutes les releases d'une série chez la source, toutes saisons confondues.

        `title` est le nom de fichier d'où l'on part, `names` les titres sous lesquels la série est connue,
        `year` l'année qui la distingue d'une série de même nom. Avec `season`, la recherche vise cette saison.
        Renvoie aussi True si la liste est peut-être incomplète.
        """
        provider = self.provider(provider_key)
        wanted = {_normalize(name): name for name in (describe(title).name, *names) if _normalize(name)}
        texts = [describe(title).name]
        texts += [name for key, name in wanted.items() if key != _normalize(texts[0])]
        if season is not None:
            texts = [f"{text} S{season:02d}" for text in texts]
        key = (provider.key, tuple(texts), year)
        with self._lock:
            cached = self._series.get(key)
        if cached and time.monotonic() - cached[0] <= self.CACHE_TTL_S:
            return cached[1], cached[2]

        def same_series(release: Release) -> bool:
            candidates = {_normalize(n) for n in (release.name, describe(release.title).name, release.original_title)}
            written = title_year(release.title)
            return release.kind == "tv" and bool(candidates & wanted.keys()) and not (year and written and written != year)

        found: dict[str, Release] = {}
        partial = False
        try:
            for index, text in enumerate(texts):
                pages = self.MAX_SERIES_PAGES if index == 0 else self.MAX_OTHER_PAGES
                for page in range(1, pages + 1):
                    result = provider.search(Query(text=text, kind="tv"), page)
                    found.update((r.id, r) for r in result.releases if same_series(r))
                    if result.last:
                        break
                else:
                    partial = True
        except RateLimited:
            if not found:
                raise
            return sorted(found.values(), key=_by_quality), True  # pas gardé : à relire plus tard
        releases = sorted(found.values(), key=_by_quality)
        with self._lock:
            if len(self._series) >= self.MAX_CURSORS:
                self._series.clear()
            self._series[key] = (time.monotonic(), releases, partial)
        return releases, partial

    def search(self, provider_key: str, query: Query, offset: int = 0, refresh: bool = False) -> Batch:
        """Les résultats qui suivent les `offset` déjà affichés."""
        provider = self.provider(provider_key)
        local = FILTERS - provider.native_filters
        remote_query = query.without(local)
        with self._lock:
            cursor = self._cursor(provider, remote_query, refresh)
            found = [r for r in cursor.releases if query.accepts(r, local)]
            end = offset + self.BATCH_SIZE
            calls, limited = 0, False
            # un résultat de plus que le lot, pour savoir s'il y a une suite
            while len(found) <= end and not cursor.last and calls < self.MAX_CALLS:
                try:
                    page = provider.search(remote_query, cursor.next_page)
                except RateLimited:
                    if not found[offset:]:
                        raise
                    limited = True
                    break
                calls += 1
                cursor.next_page += 1
                cursor.last = page.last
                cursor.total = page.total
                fresh = [r for r in page.releases if r.id not in cursor.seen]
                cursor.seen.update(r.id for r in fresh)
                cursor.releases += fresh
                found += [r for r in fresh if query.accepts(r, local)]
            return Batch(
                releases=found[offset:end],
                more=len(found) > end or not cursor.last,
                total=cursor.total,
                exact=remote_query == query,
                limited=limited,
            )

    def _cursor(self, provider: Provider, query: Query, refresh: bool) -> _Cursor:
        key = (provider.key, query)
        cursor = self._cursors.get(key)
        if refresh or not cursor or time.monotonic() - cursor.created > self.CACHE_TTL_S:
            if len(self._cursors) >= self.MAX_CURSORS:
                self._cursors.clear()
            cursor = self._cursors[key] = _Cursor()
        return cursor
