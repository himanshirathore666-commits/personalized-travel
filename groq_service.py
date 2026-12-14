"""Groq AI service for generating structured travel itineraries."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import HTTPException
from groq import Groq

from config import get_settings
from models import ActivityBlock, DayPlan, StructuredItinerary, TravelRequest


def _get_groq_client() -> Groq:
    settings = get_settings()
    if not settings.is_groq_configured:
        raise HTTPException(
            status_code=503,
            detail="GROQ_API_KEY is not configured. Please add it to backend/.env.",
        )
    return Groq(api_key=settings.groq_api_key)


def _strip_code_fences(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _normalize_activity(block: Any, fallback_title: str) -> ActivityBlock:
    if isinstance(block, dict):
        title = str(block.get("title") or fallback_title).strip()
        description = str(
            block.get("description") or block.get("activity") or "Explore local highlights."
        ).strip()
        location = str(block.get("location") or "").strip()
        return ActivityBlock(title=title, description=description, location=location)
    if isinstance(block, str) and block.strip():
        return ActivityBlock(title=fallback_title, description=block.strip(), location="")
    return ActivityBlock(
        title=fallback_title,
        description="Free time to explore the neighborhood at your own pace.",
        location="",
    )


def _normalize_itinerary_payload(raw_data: dict[str, Any], req: TravelRequest) -> StructuredItinerary:
    title = str(raw_data.get("title") or f"{req.days}-Day {req.destination} Escape").strip()
    summary = str(
        raw_data.get("summary")
        or f"A personalized {req.days}-day {req.travel_style} itinerary for {req.destination}."
    ).strip()
    estimated_total_cost = str(raw_data.get("estimated_total_cost") or "Varies by season").strip()
    best_time_to_visit = str(raw_data.get("best_time_to_visit") or "").strip()

    highlights = [str(item).strip() for item in (raw_data.get("highlights") or []) if str(item).strip()]
    local_transport_tips = [
        str(item).strip() for item in (raw_data.get("local_transport_tips") or []) if str(item).strip()
    ]
    packing_tips = [
        str(item).strip() for item in (raw_data.get("packing_tips") or []) if str(item).strip()
    ]

    raw_days = raw_data.get("days_plan") or raw_data.get("days") or []
    normalized_days: list[DayPlan] = []
    for index, day_item in enumerate(raw_days, start=1):
        if not isinstance(day_item, dict):
            continue
        day_num = int(day_item.get("day") or index)
        day_title = str(day_item.get("title") or f"Day {day_num} in {req.destination}").strip()
        normalized_days.append(
            DayPlan(
                day=day_num,
                title=day_title,
                theme=str(day_item.get("theme") or req.travel_style.title()).strip(),
                morning=_normalize_activity(day_item.get("morning"), "Morning Exploration"),
                afternoon=_normalize_activity(day_item.get("afternoon"), "Afternoon Discovery"),
                evening=_normalize_activity(day_item.get("evening"), "Evening Experience"),
                dining=str(day_item.get("dining") or "").strip(),
                tips=str(day_item.get("tips") or "").strip(),
                estimated_cost=str(day_item.get("estimated_cost") or "").strip(),
            )
        )

    if not normalized_days:
        raise ValueError("Model response did not include any day-by-day plan items.")

    return StructuredItinerary(
        title=title,
        summary=summary,
        estimated_total_cost=estimated_total_cost,
        best_time_to_visit=best_time_to_visit,
        highlights=highlights,
        days_plan=normalized_days,
        local_transport_tips=local_transport_tips,
        packing_tips=packing_tips,
    )


def generate_structured_itinerary(req: TravelRequest) -> StructuredItinerary:
    """Call Groq llama-3.3-70b-versatile to produce a structured JSON itinerary."""
    settings = get_settings()
    client = _get_groq_client()

    system_prompt = (
        "You are an expert luxury and independent travel concierge. "
        "Always respond with a single valid JSON object matching the exact schema requested. "
        "Do not include markdown, commentary, or text outside the JSON object. "
        "Make recommendations realistic, geographically coherent within each day, "
        "tailored to the traveler's budget, style, group size, and special preferences."
    )

    schema_instructions = {
        "title": "Compelling trip title",
        "summary": "2-3 sentence overview tailored to the traveler",
        "estimated_total_cost": "Estimated total trip cost range in USD for the group (e.g., '$1,800 - $2,400')",
        "best_time_to_visit": "Best months or season to go",
        "highlights": ["3 to 5 key highlights"],
        "days_plan": [
            {
                "day": 1,
                "title": "Short evocative day title",
                "theme": "Day theme",
                "morning": {"title": "Activity name", "description": "2-3 sentences", "location": "Area or venue"},
                "afternoon": {"title": "Activity name", "description": "2-3 sentences", "location": "Area or venue"},
                "evening": {"title": "Activity name", "description": "2-3 sentences", "location": "Area or venue"},
                "dining": "Specific breakfast/lunch/dinner or neighborhood dining suggestions matching budget",
                "tips": "Practical timing, ticket, or booking tip for the day",
                "estimated_cost": "Daily cost estimate in USD (e.g., '$140 - $190')",
            }
        ],
        "local_transport_tips": ["2 to 4 concise transport tips"],
        "packing_tips": ["3 to 5 practical packing items"],
    }

    user_prompt = (
        f"Create a detailed {req.days}-day travel itinerary for {req.destination}.\n"
        f"- Travelers: {req.travelers}\n"
        f"- Budget Tier: {req.budget}\n"
        f"- Travel Style: {req.travel_style}\n"
        f"- Special Preferences: {req.preferences or 'Well-rounded iconic sights and authentic local gems'}\n\n"
        f"Return JSON strictly following this structure with exactly {req.days} entries in days_plan:\n"
        f"{json.dumps(schema_instructions, indent=2)}"
    )

    try:
        completion = client.chat.completions.create(
            model=settings.groq_model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.7,
            max_tokens=4096,
            response_format={"type": "json_object"},
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Groq API request failed: {exc}",
        ) from exc

    raw_content = completion.choices[0].message.content or ""
    cleaned = _strip_code_fences(raw_content)

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to parse structured itinerary JSON from Groq: {exc}",
        ) from exc

    try:
        return _normalize_itinerary_payload(parsed, req)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Groq returned an unexpected itinerary format: {exc}",
        ) from exc
