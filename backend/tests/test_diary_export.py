import csv
import io
from decimal import Decimal

from app.services.diary_export import encode_csv


def test_keeps_numbers_and_neutralizes_spreadsheet_formulas():
    result = encode_csv(("Название", "Вес"), [(" \t=1+1", Decimal("12.50")), ("Тяга; горизонтальная", None)])
    assert list(csv.reader(io.StringIO(result.decode("utf-8-sig")), delimiter=";")) == [
        ["Название", "Вес"], ["' \t=1+1", "12,50"], ["Тяга; горизонтальная", ""],
    ]
