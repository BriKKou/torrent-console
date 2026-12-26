import unittest

from releases import describe, scope, title_year


class DescribeTest(unittest.TestCase):
    def test_movie(self):
        info = describe("Anniversary.2025.MULTI.VFF.2160p.WEBRip.DV.HDR10Plus.AC3.5.1.x265-Neostark")
        self.assertEqual((info.name, info.year, info.resolution, info.source), ("Anniversary", "2025", "2160p", "WEBRip"))
        self.assertEqual(info.langs, ("MULTI", "VFF"))
        self.assertEqual((info.hdr, info.codec), (("DV", "HDR10+"), "H265"))

    def test_year_in_title(self):
        info = describe("Blade.Runner.2049.2017.MULTi.TRUEFRENCH.2160p.BluRay.REMUX.HDR.HEVC-GRP")
        self.assertEqual((info.name, info.year, info.source), ("Blade Runner 2049", "2017", "Remux"))

    def test_title_starting_with_year(self):
        self.assertEqual(describe("1917.2019.MULTi.VF2.1080p.BluRay.HDLight.x265-NOTAG").name, "1917")

    def test_series(self):
        info = describe("Lupin.S03E05.MULTI.VFF.1080p.WEB.EAC3.x264-cakes")
        self.assertEqual((info.name, info.season, info.source, info.codec), ("Lupin", "S03E05", "WEB-DL", "H264"))

    def test_seasons_and_episodes(self):
        cases = {
            "Show.S02E05.1080p": ((2,), (5,), False),
            "Show.S01E01-E03.1080p": ((1,), (1, 2, 3), False),
            "Show.S01E01E02.720p": ((1,), (1, 2), False),
            "Show.S02.MULTI.1080p": ((2,), (), False),
            "Show Saison 2 FRENCH": ((2,), (), False),
            "Show.Saison.1.Episode.4.VF": ((1,), (4,), False),
            "Show.2x07.HDTV": ((2,), (7,), False),
            "Show.S01-S03.COMPLETE.1080p": ((1, 2, 3), (), False),
            "Show Saisons 1 à 4 FRENCH": ((1, 2, 3, 4), (), False),
            "Show.INTEGRALE.MULTI.1080p": ((), (), True),
            "Show.L.Intégrale.FRENCH": ((), (), True),
            "Show.S01.COMPLETE.720p": ((1,), (), False),
            "Show.1920x1080": ((), (), False),
        }
        for title, expected in cases.items():
            with self.subTest(title):
                covered = scope(title)
                self.assertEqual((covered.seasons, covered.episodes, covered.complete), expected)

    def test_bonus_and_parts_are_not_a_full_season(self):
        for title in ("Show.S01.BONUS.VOSTFR", "Show.S05.Vol.1.MULTI", "Show Saison 4 Partie 2", "Show.S02.PART2.1080p"):
            with self.subTest(title):
                self.assertTrue(scope(title).extra)
        for title in ("Show.S01.MULTI.1080p", "Show.S01.+.BONUS.1080p", "Show.S00E19.BONUS", "Show.INTEGRALE.BONUS"):
            with self.subTest(title):
                self.assertFalse(scope(title).extra)

    def test_series_name_stops_before_the_season(self):
        for title in ("Show.Saison.2.FRENCH.1080p", "Show INTEGRALE MULTI", "Show.S01-S03.1080p", "Show.2x07.HDTV"):
            with self.subTest(title):
                self.assertEqual(describe(title).name, "Show")

    def test_year_distinguishing_a_series(self):
        self.assertEqual(title_year("Doctor.Who.2005.S01.1080p"), "2005")
        self.assertEqual(title_year("Doctor.Who.S01.2005.1080p"), "")

    def test_unknown_quality(self):
        info = describe("Un.Film.Sans.Tags")
        self.assertEqual((info.resolution, info.source, info.langs), ("SD", "Autre", ()))


if __name__ == "__main__":
    unittest.main()
