import pytest

from app.data.supplements_catalog import catalog_by_key, user_entry_from_catalog
from app.routers.supplements import _stack_response
from app.services.notification_prefs import normalize_supplement_schedule


@pytest.mark.parametrize("key", ["soy_protein_isolate", "endurance_carbohydrates"])
def test_situational_catalog_entries_do_not_create_default_reminders(key: str) -> None:
    item = catalog_by_key()[key]
    entry = user_entry_from_catalog(item)

    assert not item["recommended"]
    assert entry["key"] == key
    assert normalize_supplement_schedule(entry) == []


@pytest.mark.parametrize(
    ("key", "saved_dose", "dose_context"),
    [
        ("caffeine", "150 мг", "200 мг за раз"),
        ("magnesium", "300 мг", "элементарного магния"),
        ("vitamin_d3", "1000 МЕ", "по показаниям"),
    ],
)
def test_catalog_dose_guidance_does_not_replace_saved_dose(
    key: str, saved_dose: str, dose_context: str,
) -> None:
    item = catalog_by_key()[key]
    entry = user_entry_from_catalog(item)

    assert dose_context in item["dose_notes"]
    assert not item["recommended"]
    assert entry["dose"] == ""
    assert normalize_supplement_schedule(entry) == []

    saved = {**entry, "dose": saved_dose, "times": ["08:00"]}
    response = _stack_response([saved])
    assert response.items[0].dose == saved_dose
    assert response.items[0].times == ["08:00"]
