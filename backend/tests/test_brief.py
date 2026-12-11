"""Unit tests for the deterministic brief and checklist builder."""

from app.brief import UNCONFIRMED_VALUE, build_brief
from app.models import Point


def test_unconfirmed_brief_fields_all_read_to_be_confirmed():
    points = [
        Point(
            id="p1",
            label="Unclear",
            category="style",
            point="Modern style",
            quote="modern",
            source="request",
        ),
        Point(
            id="p2",
            label="Missing",
            category="budget",
            point="No budget given",
            quote=None,
            source="request",
        ),
        Point(
            id="p3",
            label="Confirmed",
            category="date",
            point="Fake unverified date",
            quote=None,
            source="request",
            unverified=True,
        ),
    ]
    brief_fields, checklist = build_brief(points)
    assert len(brief_fields) == 8
    assert all(item.value == UNCONFIRMED_VALUE for item in brief_fields)
    assert all(item.from_point_id is None for item in brief_fields)
    assert checklist == []


def test_confirmed_points_populate_brief_and_checklist():
    points = [
        Point(
            id="p1",
            label="Confirmed",
            category="deliverable",
            point="5-page dental clinic website",
            quote="5-page marketing website",
            source="request",
        ),
        Point(
            id="p2",
            label="Confirmed",
            category="feature",
            point="Appointment booking form",
            quote="appointment booking form",
            source="request",
        ),
        Point(
            id="p3",
            label="Confirmed",
            category="feature",
            point="Google Maps embed",
            quote="Google Maps embed",
            source="request",
        ),
        Point(
            id="p4",
            label="Confirmed",
            category="budget",
            point="$3,500",
            quote="Budget is $3,500",
            source="request",
        ),
        Point(
            id="p5",
            label="Unclear",
            category="date",
            point="ASAP",
            quote="ASAP",
            source="request",
        ),
    ]

    brief_fields, checklist = build_brief(points)
    by_field = {item.field: item for item in brief_fields}

    assert by_field["Deliverable"].value == "5-page dental clinic website"
    assert by_field["Deliverable"].from_point_id == "p1"
    assert by_field["Features"].value == "Appointment booking form; Google Maps embed"
    assert by_field["Budget"].value == "$3,500"
    assert by_field["Deadline"].value == UNCONFIRMED_VALUE
    assert by_field["Style"].value == UNCONFIRMED_VALUE
    assert [c.text for c in checklist] == [
        "5-page dental clinic website",
        "Appointment booking form",
        "Google Maps embed",
    ]
    assert all(c.done is False for c in checklist)
