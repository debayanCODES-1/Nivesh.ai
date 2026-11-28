import re

_ONES = {
    "zero": 0, "oh": 0, "ek": 1, "one": 1, "do": 2, "two": 2,
    "teen": 3, "three": 3, "char": 4, "four": 4, "panch": 5, "five": 5,
    "chhe": 6, "cheh": 6, "six": 6, "saat": 7, "seven": 7, "aath": 8,
    "eight": 8, "nau": 9, "nine": 9, "das": 10, "ten": 10,
    "gyarah": 11, "eleven": 11, "barah": 12, "twelve": 12,
    "terah": 13, "thirteen": 13, "chaudah": 14, "fourteen": 14,
    "pandrah": 15, "fifteen": 15, "solah": 16, "sixteen": 16,
    "satrah": 17, "seventeen": 17, "atharah": 18, "eighteen": 18,
    "unnis": 19, "nineteen": 19,
}
_TENS = {
    "twenty": 20, "bees": 20, "thirty": 30, "tees": 30,
    "forty": 40, "chalis": 40, "fifty": 50, "pachas": 50,
    "sixty": 60, "saath": 60, "seventy": 70, "sattar": 70,
    "eighty": 80, "assi": 80, "ninety": 90, "nabbe": 90,
}
_WORDS = _ONES | _TENS | {
    "hundred": 100, "sau": 100, "thousand": 1000, "hazaar": 1000,
    "lakh": 100000, "lac": 100000, "million": 1000000,
}


def parse_spoken_number(text: str) -> float | None:
    """Parse common English/Hindi trading numerals, returning None on unknown words."""
    normalized = text.lower().replace(",", "").replace("-", " ")
    tokens = re.findall(r"\d+(?:\.\d+)?|[a-z]+", normalized)
    if not tokens:
        return None
    if len(tokens) == 1 and re.fullmatch(r"\d+(?:\.\d+)?", tokens[0]):
        return float(tokens[0])

    total = 0
    current = 0
    for token in tokens:
        if token.isdigit():
            current += int(token)
            continue
        if token.replace(".", "", 1).isdigit() and "." in token:
            current += float(token)
            continue
        value = _WORDS.get(token)
        if value is None:
            return None
        if value == 100:
            current = max(current, 1) * 100
        elif value >= 1000:
            total += max(current, 1) * value
            current = 0
        else:
            current += value
    result = total + current
    return float(result)
