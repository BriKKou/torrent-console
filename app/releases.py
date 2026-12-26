"""Lecture des noms de releases (« Film.2024.MULTI.VFF.2160p.WEB-DL.DV.H265-GRP »), commune à toutes les sources."""
import re
from dataclasses import dataclass

LANGS = ("MULTI", "TRUEFRENCH", "VFF", "VFQ", "VFI", "VF2", "VOF", "VF", "FRENCH", "VOSTFR", "SUBFRENCH", "VO")
# Le premier motif qui correspond gagne
SOURCES = (
    ("Remux", "REMUX"),
    ("HDLight", "HDLIGHT|4KLIGHT"),
    ("WEBRip", "WEB-?RIP"),
    ("WEB-DL", "WEB-?DL|WEB"),
    ("BluRay", "BLU-?RAY|BDRIP|BRRIP"),
    ("HDTV", "HDTV"),
    ("DVD", "DVD-?RIP|DVD"),
    ("CAM", "CAM|HDCAM|TS|HDTS|TELESYNC"),
)
RESOLUTIONS = (("2160p", "2160P|4K|UHD"), ("1080p", "1080[PI]"), ("720p", "720P"))
HDR = (("DV", "DV|DOVI"), ("HDR10+", r"HDR10PLUS|HDR10\+"), ("HDR", "HDR10|HDR"))
CODECS = (("H265", r"X265|H\.?265|HEVC"), ("H264", r"X264|H\.?264|AVC"), ("AV1", "AV1"))
# Premier tag technique : ce qui précède est le titre
TECH = re.compile(r"(?<![A-Z0-9])(?:2160P|1080[PI]|720P|4K|UHD|MULTI|TRUEFRENCH|FRENCH|VFF|VFQ|VFI|VF2|VOF|VOSTFR"
                  r"|WEB|WEB-?DL|WEB-?RIP|BLU-?RAY|HDLIGHT|REMUX|HDTV)(?![A-Z0-9])")
YEAR = re.compile(r"(?<![0-9])(?:19|20)[0-9]{2}(?![0-9])")

# Saisons et épisodes, sous les formes courantes. La première forme qui correspond gagne.
_START, _END, _SEP = r"(?<![A-ZÀ-Ü0-9])", r"(?![A-ZÀ-Ü0-9])", r"[ ._]*"
_WORD = r"(?:SAISONS?|SEASONS?)"
EPISODE = re.compile(rf"{_START}S(\d{{1,2}}){_SEP}E(\d{{1,3}})((?:(?:-E?|E)\d{{1,3}})*){_END}")     # S01E02, S01E01-E03
SEASON_RANGES = (
    re.compile(rf"{_START}S(\d{{1,2}})(?:{_SEP}-{_SEP}S|-)(\d{{1,2}}){_END}"),                        # S01-S03, S01-03
    re.compile(rf"{_START}{_WORD}{_SEP}(\d{{1,2}}){_SEP}(?:-|À|A|AU|TO){_SEP}(?:{_WORD}|S)?{_SEP}(\d{{1,2}}){_END}"),
)
SEASON_WORD = re.compile(rf"{_START}{_WORD}{_SEP}(\d{{1,2}}){_END}"                                  # Saison 2
                         rf"(?:{_SEP}(?:[EÉ]PISODE|EP){_SEP}(\d{{1,3}}){_END})?")
SEASON = re.compile(rf"{_START}S(\d{{1,2}}){_END}")
CROSSED = re.compile(rf"{_START}(\d{{1,2}})X(\d{{2,3}}){_END}")                                      # 2x05
INTEGRALE = re.compile(rf"{_START}(?:INT[EÉ]GRALE|COMPLETE{_SEP}SERIES){_END}")
COMPLETE = re.compile(rf"{_START}COMPLETE{_END}")
# Juste après la saison : ce n'est qu'un morceau, ou ses bonus (« S01.+.BONUS » reste une saison entière)
EXTRA = re.compile(rf"[ ._-]*(?:BONUS|(?:PART|PARTIE|VOL|VOLUME){_SEP}(?:\d{{1,2}}|[IV]+)){_END}")


@dataclass(frozen=True)
class Scope:
    """Ce que couvre une release de série."""
    seasons: tuple[int, ...] = ()
    episodes: tuple[int, ...] = ()  # vide avec une saison : saison entière
    complete: bool = False          # intégrale dont les saisons ne sont pas précisées
    start: int | None = None        # position de la mention dans le nom
    extra: bool = False             # bonus ou partie d'une saison : pas la saison entière

    @property
    def label(self) -> str:
        """« S03 » ou « S03E05 » (première saison, premier épisode), vide si aucune."""
        if not self.seasons:
            return ""
        return f"S{self.seasons[0]:02d}" + (f"E{self.episodes[0]:02d}" if self.episodes else "")


def scope(title: str) -> Scope:
    upper = title.upper()
    integrale = INTEGRALE.search(upper)
    seasons, episodes, found = (), (), None
    if found := EPISODE.search(upper):
        first = int(found[2])
        last = max([first, *map(int, re.findall(r"\d+", found[3]))])
        seasons, episodes = (int(found[1]),), tuple(range(first, last + 1))
    elif found := next(filter(None, (pattern.search(upper) for pattern in SEASON_RANGES)), None):
        seasons = tuple(range(int(found[1]), int(found[2]) + 1)) or (int(found[1]),)
    elif found := SEASON_WORD.search(upper) or CROSSED.search(upper):
        seasons = (int(found[1]),)
        episodes = (int(found[2]),) if found[2] else ()
    elif found := SEASON.search(upper):
        seasons = (int(found[1]),)
    starts = [match.start() for match in (found, integrale) if match]
    complete = not seasons and bool(integrale or COMPLETE.search(upper))
    extra = bool(seasons and not episodes and EXTRA.match(upper, found.end()))
    return Scope(seasons, episodes, complete, min(starts, default=None), extra)


def title_year(title: str) -> str:
    """Année écrite avant la saison (« Show.2005.S01 ») : elle distingue deux séries de même nom."""
    start = scope(title).start
    years = [m for m in YEAR.finditer(title) if 0 < m.start() and (start is None or m.end() <= start)]
    info_year = describe(title).year
    return info_year if years and info_year in [m.group() for m in years] else ""


@dataclass(frozen=True)
class ReleaseInfo:
    name: str
    year: str
    season: str
    resolution: str
    langs: tuple[str, ...]
    source: str
    hdr: tuple[str, ...]
    codec: str


def _has(text: str, pattern: str) -> bool:
    return re.search(rf"(?<![A-Z0-9])(?:{pattern})(?![A-Z0-9])", text) is not None


def _first(text: str, choices, default: str = "") -> str:
    return next((label for label, pattern in choices if _has(text, pattern)), default)


def describe(title: str) -> ReleaseInfo:
    upper = title.upper()
    tech = TECH.search(upper)
    end = tech.start() if tech else len(title)
    # « Blade.Runner.2049.2017 » : l'année est la dernière avant les tags
    years = [m for m in YEAR.finditer(title) if 0 < m.start() < end]
    year = years[-1] if years else None
    covered = scope(title)
    cut = min([start for start in (year.start() if year else None, covered.start) if start is not None] + [end])
    hdr = [label for label, pattern in HDR if _has(upper, pattern)]
    if "HDR10+" in hdr and "HDR" in hdr:
        hdr.remove("HDR")
    return ReleaseInfo(
        name=re.sub(r"[._]+", " ", title[:cut]).strip(" -([") or title,
        year=year.group() if year else "",
        season=covered.label,
        resolution=_first(upper, RESOLUTIONS, "SD"),
        langs=tuple(lang for lang in LANGS if _has(upper, lang)),
        source=_first(upper, SOURCES, "Autre"),
        hdr=tuple(hdr),
        codec=_first(upper, CODECS),
    )
