"""Supabase database service for itineraries and bookings CRUD operations."""

from __future__ import annotations

from datetime import date
from typing import Any, Optional

from fastapi import HTTPException
from supabase import Client, create_client

from config import get_settings
from models import BookingCreate, BookingUpdate, ItineraryCreate, ItineraryUpdate

_supabase_client: Optional[Client] = None


def get_supabase_client(*, required: bool = True) -> Optional[Client]:
    """Return a cached Supabase client or raise 503 if required and unconfigured."""
    global _supabase_client
    settings = get_settings()

    if not settings.is_supabase_configured:
        if required:
            raise HTTPException(
                status_code=503,
                detail=(
                    "Supabase is not configured. Set SUPABASE_URL and SUPABASE_KEY in backend/.env."
                ),
            )
        return None

    if _supabase_client is None:
        _supabase_client = create_client(settings.supabase_url, settings.supabase_key)

    return _supabase_client


def _handle_db_error(action: str, exc: Exception) -> HTTPException:
    message = str(exc)
    lowered = message.lower()
    if "relation" in lowered and "does not exist" in lowered:
        return HTTPException(
            status_code=503,
            detail=(
                f"Database table missing while trying to {action}. "
                "Please run backend/supabase_schema.sql in your Supabase SQL Editor."
            ),
        )
    if "row-level security" in lowered or "permission denied" in lowered:
        return HTTPException(
            status_code=403,
            detail=(
                f"Supabase permission denied while trying to {action}. "
                "Verify RLS policies in backend/supabase_schema.sql or use a valid key."
            ),
        )
    return HTTPException(status_code=500, detail=f"Database error while trying to {action}: {message}")


def _estimate_booking_price(start_date: date, end_date: date, travelers: int, tier: str) -> float:
    nights = max((end_date - start_date).days, 1)
    nightly_rates = {
        "budget": 85.0,
        "standard": 160.0,
        "comfort": 260.0,
        "luxury": 480.0,
    }
    base_rate = nightly_rates.get(tier, 160.0)
    # Extra travelers share room/logistics partially rather than linear 100%
    multiplier = 1.0 + max(travelers - 1, 0) * 0.45
    return round(nights * base_rate * multiplier, 2)


# ---------------------------------------------------------------------------
# Itineraries CRUD
# ---------------------------------------------------------------------------

def create_itinerary_record(payload: dict[str, Any]) -> dict[str, Any]:
    client = get_supabase_client(required=True)
    try:
        response = client.table("itineraries").insert(payload).execute()
        if not response.data:
            raise HTTPException(status_code=500, detail="Supabase returned no data after insert.")
        return response.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("save itinerary", exc) from exc


def list_itineraries(destination: Optional[str] = None, limit: int = 50) -> list[dict[str, Any]]:
    client = get_supabase_client(required=True)
    try:
        query = client.table("itineraries").select("*").order("created_at", desc=True).limit(limit)
        if destination and destination.strip():
            query = query.ilike("destination", f"%{destination.strip()}%")
        response = query.execute()
        return response.data or []
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("list itineraries", exc) from exc


def get_itinerary_by_id(itinerary_id: str) -> dict[str, Any]:
    client = get_supabase_client(required=True)
    try:
        response = (
            client.table("itineraries").select("*").eq("id", itinerary_id).limit(1).execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Itinerary not found.")
        return response.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("fetch itinerary", exc) from exc


def create_manual_itinerary(data: ItineraryCreate) -> dict[str, Any]:
    record = {
        "destination": data.destination,
        "days": data.days,
        "budget": data.budget,
        "travel_style": data.travel_style,
        "preferences": data.preferences,
        "title": data.title,
        "summary": data.summary,
        "estimated_total_cost": data.estimated_total_cost,
        "itinerary_data": data.itinerary_data,
    }
    return create_itinerary_record(record)


def update_itinerary(itinerary_id: str, data: ItineraryUpdate) -> dict[str, Any]:
    client = get_supabase_client(required=True)
    updates = data.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No fields provided to update.")

    try:
        response = (
            client.table("itineraries").update(updates).eq("id", itinerary_id).execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Itinerary not found.")
        return response.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("update itinerary", exc) from exc


def delete_itinerary(itinerary_id: str) -> dict[str, str]:
    client = get_supabase_client(required=True)
    try:
        response = client.table("itineraries").delete().eq("id", itinerary_id).execute()
        if not response.data:
            raise HTTPException(status_code=404, detail="Itinerary not found.")
        return {"status": "deleted", "id": itinerary_id}
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("delete itinerary", exc) from exc


# ---------------------------------------------------------------------------
# Bookings CRUD
# ---------------------------------------------------------------------------

def list_bookings(status: Optional[str] = None, limit: int = 100) -> list[dict[str, Any]]:
    client = get_supabase_client(required=True)
    try:
        query = client.table("bookings").select("*").order("created_at", desc=True).limit(limit)
        if status and status.strip() and status.lower() != "all":
            query = query.eq("status", status.strip().lower())
        response = query.execute()
        return response.data or []
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("list bookings", exc) from exc


def get_booking_by_id(booking_id: str) -> dict[str, Any]:
    client = get_supabase_client(required=True)
    try:
        response = client.table("bookings").select("*").eq("id", booking_id).limit(1).execute()
        if not response.data:
            raise HTTPException(status_code=404, detail="Booking not found.")
        return response.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("fetch booking", exc) from exc


def create_booking(data: BookingCreate) -> dict[str, Any]:
    client = get_supabase_client(required=True)

    estimated_price = (
        data.estimated_price
        if data.estimated_price is not None
        else _estimate_booking_price(
            data.start_date, data.end_date, data.travelers_count, data.accommodation_tier
        )
    )

    payload: dict[str, Any] = {
        "itinerary_id": data.itinerary_id,
        "destination": data.destination,
        "traveler_name": data.traveler_name,
        "traveler_email": data.traveler_email,
        "traveler_phone": data.traveler_phone,
        "start_date": data.start_date.isoformat(),
        "end_date": data.end_date.isoformat(),
        "travelers_count": data.travelers_count,
        "accommodation_tier": data.accommodation_tier,
        "special_requests": data.special_requests,
        "status": "pending",
        "estimated_price": estimated_price,
    }

    try:
        response = client.table("bookings").insert(payload).execute()
        if not response.data:
            raise HTTPException(status_code=500, detail="Supabase returned no data after booking insert.")
        return response.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("create booking", exc) from exc


def update_booking(booking_id: str, data: BookingUpdate) -> dict[str, Any]:
    client = get_supabase_client(required=True)
    existing = get_booking_by_id(booking_id)

    updates = data.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No booking fields provided to update.")

    effective_start = updates.get("start_date") or date.fromisoformat(existing["start_date"])
    effective_end = updates.get("end_date") or date.fromisoformat(existing["end_date"])
    if effective_end < effective_start:
        raise HTTPException(
            status_code=422, detail="End date must be on or after the start date."
        )

    if "start_date" in updates:
        updates["start_date"] = updates["start_date"].isoformat()
    if "end_date" in updates:
        updates["end_date"] = updates["end_date"].isoformat()

    # Recompute estimated price if trip sizing changed and caller didn't supply a custom price
    if "estimated_price" not in updates and any(
        key in updates for key in ("start_date", "end_date", "travelers_count", "accommodation_tier")
    ):
        travelers = updates.get("travelers_count", existing.get("travelers_count", 1))
        tier = updates.get("accommodation_tier", existing.get("accommodation_tier", "standard"))
        updates["estimated_price"] = _estimate_booking_price(
            effective_start, effective_end, int(travelers), str(tier)
        )

    try:
        response = client.table("bookings").update(updates).eq("id", booking_id).execute()
        if not response.data:
            raise HTTPException(status_code=404, detail="Booking not found.")
        return response.data[0]
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("update booking", exc) from exc


def delete_booking(booking_id: str) -> dict[str, str]:
    client = get_supabase_client(required=True)
    try:
        response = client.table("bookings").delete().eq("id", booking_id).execute()
        if not response.data:
            raise HTTPException(status_code=404, detail="Booking not found.")
        return {"status": "deleted", "id": booking_id}
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_db_error("delete booking", exc) from exc
