import json
from pathlib import Path

from voice_trades_parser import SignalParser


def test_all_100_json_fixtures_match_expected_output():
    path = Path(__file__).parents[1] / "bench" / "fixtures" / "signals.jsonl"
    fixtures = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    assert len(fixtures) >= 100
    parser = SignalParser()
    for fixture in fixtures:
        signal = parser.parse(fixture["transcript"])
        assert signal is not None
        assert signal.model_dump(mode="json") == fixture["expected"]
