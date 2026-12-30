import unittest

from caption_report import classify


class CaptionReportTests(unittest.TestCase):
    def result(self, **changes):
        sample = dict(foreign=0, samePage=True, state="live", buffer=30, window=32,
                      requested=90, secondsPlayed=90.2, sessionChanged=False,
                      frames=2250, audioBytes=1050000, audioMs=115000,
                      samples=356, hidden=0, signal=310, finals=4, matched=7)
        return classify(sample | changes)

    def test_requires_moving_audio_video_and_a_full_delayed_session(self):
        self.assertEqual(self.result(), "visible")
        for field in ("buffer", "window", "requested", "secondsPlayed", "frames",
                      "audioBytes", "audioMs", "samePage"):
            with self.subTest(field=field):
                self.assertEqual(self.result(**{field: 0}), "incomplete")
        self.assertEqual(self.result(sessionChanged=True), "incomplete")
        self.assertEqual(self.result(hidden=356), "incomplete")
        self.assertEqual(self.result(foreign=1), "wrong_channel")
        self.assertEqual(self.result(languageErrors=1), "wrong_language")

    def test_wrong_model_or_text_direction_cannot_qualify(self):
        self.assertEqual(classify({"language": "fa", "dir": "rtl"}, "ar"), "wrong_language")
        self.assertEqual(classify({"language": "en", "dir": "rtl"}, "en"), "wrong_language")

    def test_separates_signal_recognition_and_display(self):
        self.assertEqual(self.result(signal=0), "no_signal")
        self.assertEqual(self.result(finals=0, matched=0), "no_final")
        self.assertEqual(self.result(matched=0), "not_seen")
        self.assertEqual(classify({"foreign": 0, "error": "TimeoutError"}), "incomplete")
