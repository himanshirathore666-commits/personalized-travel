"""Supabase database module for itineraries and bookings."""

from __future__ import annotations

import os
from typing import Any, Optional

from dotenv import load_dotenv
from supabase import Client, create_client

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").strip()
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "").strip()


class DatabaseError(Exception):
    """Structured database exception carrying an HTTP-friendly status code."""

    def __init__(self, message: str, status_code: int = 500) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


supabase_client: Optional[Client] = None
supabase_init_error: Optional[str] = None

try:
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise ValueError(
            "SUPABASE_URL and SUPABASE_KEY must be set in your .env file."
        )
    supabase_client = create_client(SUPABASE_URL, SUPABASE_KEY)
except Exception as exc:
    supabase_init_error = str(exc)


def _get_client() -> Client:
    if supabase_client is None:
        raise DatabaseError(
            supabase_init_error
            or "Supabase client is not configured. Check SUPABASE_URL and SUPABASE_KEY in .env.",
            status_code=503,
        )
    return supabase_client


def _translate_supabase_error(action: str, exc: Exception) -> DatabaseError:
    detail = str(exc)
    lowered = detail.lower()
    if "relation" in lowered and "does not exist" in lowered:
        return DatabaseError(
            f"Supabase table missing while trying to {action}. "
            "Run the SQL schema in backend/supabase_schema.sql in your Supabase SQL Editor.",
            status_code=503,
        )
    if "foreign key" in lowered:
        return DatabaseError(
            f"Invalid itinerary_id reference while trying to {action}.",
            status_code=400,
        )
    if "invalid input syntax for type uuid" in lowered:
        return DatabaseError(
            f"Invalid UUID format provided while trying to {action}.",
            status_code=400,
        )
    if "row-level security" in lowered or "permission denied" in lowered:
        return DatabaseError(
            f"Permission denied by Supabase RLS policy while trying to {action}.",
            status_code=403,
        )
    return DatabaseError(f"Failed to {action}: {detail}", status_code=500)


def save_itinerary(
    destination: str,
    days: int,
    budget: str,
    travel_style: str,
    itinerary_data: dict[str, Any],
) -> dict[str, Any]:
    """Insert a generated itinerary into the Supabase `itineraries` table."""
    client = _get_client()
    payload = {
        "destination": destination,
        "days": days,
        "budget": budget,
        "travel_style": travel_style,
        "itinerary_data": itinerary_data,
    }
    try:
        response = client.table("itineraries").insert(payload).execute()
        if not response.data:
            raise DatabaseError("Supabase returned no row after inserting itinerary.")
        return response.data[0]
    except DatabaseError:
        raise
    except Exception as exc:
        raise _translate_supabase_error("save itinerary", exc) from exc


def get_all_itineraries() -> list[dict[str, Any]]:
    """Fetch all saved itineraries ordered from newest to oldest."""
    client = _get_client()
    try:
        response = (
            client.table("itineraries")
            .select("*")
            .order("created_at", desc=True)
            .execute()
        )
        return response.data or []
    except DatabaseError:
        raise
    except Exception as exc:
        raise _translate_supabase_error("fetch itineraries", exc) from exc


def create_booking(
    itinerary_id: Optional[str],
    user_name: str,
    user_email: str,
    travel_date: str,
    guests: int,
    status: str = "pending",
) -> dict[str, Any]:
    """Insert a new booking record into the Supabase `bookings` table."""
    client = _get_client()
    cleaned_itinerary_id = itinerary_id.strip() if isinstance(itinerary_id, str) and itinerary_id.strip() else None

    payload = {
        "itinerary_id": cleaned_itinerary_id,
        "user_name": user_name,
        "user_email": user_email,
        "travel_date": travel_date,
        "guests": guests,
        "status": status,
    }
    try:
        response = client.table("bookings").insert(payload).execute()
        if not response.data:
            raise DatabaseError("Supabase returned no row after creating booking.")
        return response.data[0]
    except DatabaseError:
        raise
    except Exception as exc:
        raise _translate_supabase_error("create booking", exc) from exc


def get_all_bookings() -> list[dict[str, Any]]:
    """Fetch all bookings ordered from newest to oldest."""
    client = _get_client()
    try:
        response = (
            client.table("bookings")
            .select("*")
            .order("created_at", desc=True)
            .execute()
        )
        return response.data or []
    except DatabaseError:
        raise
    except Exception as exc:
        raise _translate_supabase_error("fetch bookings", exc) from exc
